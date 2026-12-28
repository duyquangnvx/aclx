import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";

import { type HttpClient, httpFail } from "../../http.ts";
import { hurryTheClock } from "../../tests/clock.ts";
import { runRead, startAnswering, startService } from "./tests/service.ts";

beforeEach(() => {
  hurryTheClock();
});

const HTTP_DATE = "Sun, 06 Nov 1994 08:49:37 GMT";

async function readShows(service: HttpClient) {
  const found = await service.read({ path: ["shows"], reply: z.json() });
  return found.ok ? found.value : httpFail(found);
}

describe("a status that says why there is no reply", () => {
  test.each([500, 502, 503, 599, 600, 799])("%i is UNAVAILABLE", async (status) => {
    const { url } = await startAnswering(status, "<h1>Oops</h1>");

    const { envelope, exitCode } = await runRead(url, readShows);

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `The Podcast service cannot answer now (status ${String(status)}). The request was tried 3 times`,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "upstream" },
      },
    });
    expect(exitCode).toBe(4);
  });

  test.each([
    {
      sent: "with a token",
      client: { token: async () => "token-old" },
      message: "The Podcast service does not accept the credentials of this request (status 401)",
    },
    {
      sent: "without a token",
      client: {},
      message: "The Podcast service wants credentials, and this request had none (status 401)",
    },
  ])("401 is AUTH_REQUIRED $sent", async ({ client, message }) => {
    const { url, received } = await startAnswering(401);

    const { envelope, exitCode } = await runRead(url, readShows, { client });

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message,
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
    });
    expect(exitCode).toBe(3);
    expect(received).toHaveLength(1);
  });
});

test("408 is UNAVAILABLE, since the service did not get the whole request", async () => {
  const { url } = await startAnswering(408);

  const { envelope } = await runRead(url, readShows);

  expect(envelope).toMatchObject({
    error: {
      code: "UNAVAILABLE",
      message:
        "The Podcast service did not receive the whole request in time (status 408). The request was tried 3 times",
      outcome: "not_applied",
      recovery: { strategy: "retry" },
      details: { cause: "upstream" },
    },
  });
});

test("407 asks for a person, since a proxy wants credentials", async () => {
  const { url } = await startAnswering(407);

  const { envelope } = await runRead(url, readShows);

  expect(envelope).toMatchObject({
    error: {
      code: "UNAVAILABLE",
      message: `A proxy did not let the request to the Podcast service at ${url} through (status 407). Ask the user to check the proxy and what it allows`,
      outcome: "not_applied",
      recovery: { strategy: "manual" },
      details: { cause: "network" },
    },
  });
});

test.each([
  { status: 302, code: "UNAVAILABLE", strategy: "manual" },
  { status: 401, code: "AUTH_REQUIRED", strategy: "manual" },
  { status: 407, code: "UNAVAILABLE", strategy: "manual" },
  { status: 408, code: "UNAVAILABLE", strategy: "retry" },
  { status: 429, code: "RATE_LIMITED", strategy: "retry" },
  { status: 503, code: "UNAVAILABLE", strategy: "retry" },
])("$status counts though the rest of the reply is lost", async ({ status, code, strategy }) => {
  const { url } = await startService((request, response) => {
    response.writeHead(status, { "content-length": "100" });
    response.write("[", () => request.socket.destroy());
  });

  const { envelope } = await runRead(url, readShows);

  expect(envelope).toMatchObject({
    error: {
      code,
      message: expect.not.stringContaining("ECONNRESET") as unknown,
      recovery: { strategy },
    },
  });
});

describe("429", () => {
  test.each([
    { header: "seconds", value: "7", retryAfterMs: 7000 },
    { header: "no seconds", value: "0", retryAfterMs: 0 },
    { header: "a date", value: "Sun, 06 Nov 1994 08:50:00 GMT", retryAfterMs: 23_000 },
    {
      header: "a date as RFC 850 has it",
      value: "Sunday, 06-Nov-94 08:50:00 GMT",
      retryAfterMs: 23_000,
    },
    {
      header: "a date as asctime writes it",
      value: "Sun Nov  6 08:50:00 1994",
      retryAfterMs: 23_000,
    },
    { header: "a date that has passed", value: "Sun, 06 Nov 1994 08:00:00 GMT", retryAfterMs: 0 },
    { header: "a word", value: "soon", retryAfterMs: null },
    { header: "a negative number", value: "-1", retryAfterMs: null },
    { header: "a fraction", value: "1.5", retryAfterMs: null },
    {
      header: "a day that does not exist",
      value: "Sun, 99 Nov 1994 08:50:00 GMT",
      retryAfterMs: null,
    },
  ])("with $header in Retry-After is RATE_LIMITED", async ({ value, retryAfterMs }) => {
    const { url } = await startAnswering(429, "", { date: HTTP_DATE, "retry-after": value });

    const { envelope, exitCode } = await runRead(url, readShows);

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message: expect.stringMatching(
          /^The Podcast service is limiting requests and did not carry this one out/u,
        ) as unknown,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { retryAfterMs },
      },
    });
    expect(exitCode).toBe(4);
  });

  test("without Retry-After has null, since the service named no time", async () => {
    const { url } = await startAnswering(429);

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject({
      error: { code: "RATE_LIMITED", details: { retryAfterMs: null } },
    });
  });

  test("counts a date from now when the reply has no Date", async () => {
    const { url } = await startService((_request, response) => {
      response.sendDate = false;
      const at = new Date(Date.now() + 60_000).toUTCString();
      response.writeHead(429, { "retry-after": at }).end();
    });

    const { envelope } = await runRead(url, readShows);

    const wait: unknown = expect.toSatisfy((ms: number) => ms > 50_000 && ms <= 60_000);
    expect(envelope).toMatchObject({ error: { details: { retryAfterMs: wait } } });
  });
});

describe("a redirect", () => {
  test.each([301, 302, 303, 307, 308])(
    "with %i names the new address and sends nothing there",
    async (status) => {
      const moved = await startAnswering(200, "[]");
      const { url, received } = await startAnswering(status, "", {
        location: `${moved.url}/v2/shows?signature=hunter2#top`,
      });

      const { envelope, stderr, exitCode } = await runRead(url, readShows, {
        client: { token: async () => "token-ana" },
      });

      expect(envelope).toMatchObject({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `The Podcast service answered with a redirect to ${moved.url}/v2/shows (status ${String(status)}), and none is followed. Ask the user to check the URL ${url}`,
          outcome: "not_applied",
          recovery: { strategy: "manual" },
          details: { cause: "upstream" },
        },
      });
      expect(stderr).not.toContain("hunter2");
      expect(exitCode).toBe(4);
      expect(received).toHaveLength(1);
      expect(moved.received).toEqual([]);
    },
  );

  test("may name an address on the same server", async () => {
    const { url, received } = await startAnswering(308, "", { location: "/shows/" });

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject({
      error: {
        message: expect.stringContaining(`redirect to ${url}/shows/ (status 308)`) as unknown,
      },
    });
    expect(received).toHaveLength(1);
  });

  test.each([
    { location: "no address", headers: {} },
    { location: "one that is no web address", headers: { location: "mailto:ana@example.com" } },
    { location: "one that cannot be read", headers: { location: "http://[" } },
  ])("to $location says that there is none", async ({ headers }) => {
    const { url } = await startAnswering(302, "", headers);

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `The Podcast service sent no result, and named no usable address for it (status 302). Ask the user to check the URL ${url}`,
        recovery: { strategy: "manual" },
      },
    });
  });
});

test("names the service as it was given, which only gets a capital 'The'", async () => {
  const { url } = await startAnswering(503);

  const { envelope } = await runRead(url, readShows, { client: { service: "iTunes" } });

  expect(envelope).toMatchObject({
    error: { message: "iTunes cannot answer now (status 503). The request was tried 3 times" },
  });
});

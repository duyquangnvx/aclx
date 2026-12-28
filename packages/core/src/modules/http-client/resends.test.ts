import type { RequestListener } from "node:http";

import { describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { type HttpClient, httpFail } from "../../http.ts";
import { fail } from "../../index.ts";
import { hurryTheClock } from "../../tests/clock.ts";
import { NEW_SHOW, writing } from "../../tests/client-cli.ts";
import {
  answering,
  breakOff,
  drop,
  inTurn,
  readShows,
  reported,
  SAME_SHOW,
} from "./tests/answers.ts";
import {
  runRead,
  runWrite,
  SECURE_URL,
  startService,
  startTcp,
  useProxy,
} from "./tests/service.ts";

const LOST = "The connection to the Podcast service closed before its reply arrived (ECONNRESET)";

describe("how often a write is sent, and what is known of it then", () => {
  test.each([
    { after: "429", answer: answering(429), idempotent: 3, other: 3, outcome: "not_applied" },
    { after: "408", answer: answering(408), idempotent: 3, other: 3, outcome: "not_applied" },
    {
      after: "a status that changed nothing",
      answer: answering(503),
      idempotent: 3,
      other: 3,
      outcome: "not_applied",
    },
    { after: "500", answer: answering(500), idempotent: 3, other: 1, outcome: "unknown" },
    { after: "504", answer: answering(504), idempotent: 3, other: 1, outcome: "unknown" },
    { after: "a lost reply", answer: drop, idempotent: 3, other: 1, outcome: "unknown" },
    {
      after: "a good reply that breaks off",
      answer: breakOff,
      idempotent: 3,
      other: 1,
      outcome: "unknown",
    },
    { after: "401", answer: answering(401), idempotent: 1, other: 1, outcome: "not_applied" },
    { after: "407", answer: answering(407), idempotent: 1, other: 1, outcome: "not_applied" },
    { after: "a refusal", answer: answering(404), idempotent: 1, other: 1, outcome: "not_applied" },
    {
      after: "a refusal that nobody listed",
      answer: answering(409),
      idempotent: 1,
      other: 1,
      outcome: "unknown",
    },
    { after: "302", answer: answering(302), idempotent: 1, other: 1, outcome: "unknown" },
    { after: "307", answer: answering(307), idempotent: 1, other: 1, outcome: "not_applied" },
  ])("after $after", async ({ answer, idempotent, other, outcome }) => {
    hurryTheClock();
    const client = { notAppliedStatuses: [503] } as const;
    const same = await startService(answer);
    const another = await startService(answer);

    const put = await runWrite(same.url, writing(SAME_SHOW), { client });
    const post = await runWrite(another.url, writing(NEW_SHOW), { client });

    expect(put.envelope).toMatchObject({ ok: false, error: { outcome } });
    expect(post.envelope).toMatchObject({ ok: false, error: { outcome } });
    expect(same.received).toHaveLength(idempotent);
    expect(another.received).toHaveLength(other);
  });

  test("after no reply within the time limit", async () => {
    const { url, received } = await startService(() => undefined);

    const { envelope } = await runWrite(url, writing(SAME_SHOW), { client: { timeoutMs: 200 } });

    expect(envelope).toMatchObject({ error: { code: "UNAVAILABLE", outcome: "unknown" } });
    expect(received).toHaveLength(1);
  });

  test.each([
    { status: 502, times: 3 },
    { status: 403, times: 1 },
  ])("when a proxy answers $status for the tunnel", async ({ status, times }) => {
    hurryTheClock();
    let asked = 0;
    await useProxy((socket) => {
      asked += 1;
      socket.end(`HTTP/1.1 ${String(status)} No\r\n\r\n`);
    });

    const { envelope } = await runWrite(SECURE_URL, writing(NEW_SHOW));

    expect(envelope).toMatchObject({ error: { code: "UNAVAILABLE", outcome: "not_applied" } });
    expect(asked).toBe(times);
  });

  test.each([
    { fault: "breaks off", answer: "", times: 3 },
    { fault: "is no TLS", answer: "HTTP/1.1 400 Bad Request\r\n\r\n", times: 1 },
  ])("when the handshake $fault", async ({ answer, times }) => {
    hurryTheClock();
    let connections = 0;
    const address = await startTcp((socket) => {
      connections += 1;
      socket.once("data", () => socket.end(answer));
    });

    const { envelope } = await runWrite(`https://${address}`, writing(NEW_SHOW));

    expect(envelope).toMatchObject({ error: { code: "UNAVAILABLE", outcome: "not_applied" } });
    expect(connections).toBe(times);
  });
});

describe("which requests are idempotent", () => {
  test.each([
    { request: "PUT", handler: writing(SAME_SHOW), times: 2 },
    { request: "DELETE", handler: writing({ method: "DELETE", path: ["shows", "1"] }), times: 2 },
    { request: "POST", handler: writing(NEW_SHOW), times: 1 },
    { request: "PATCH", handler: writing({ ...SAME_SHOW, method: "PATCH" }), times: 1 },
    {
      request: "POST with an Idempotency key",
      handler: writing({ ...NEW_SHOW, idempotencyKey: "one" }),
      times: 2,
    },
    {
      request: "POST without the key it could have",
      handler: writing({ ...NEW_SHOW, idempotencyKey: undefined }),
      times: 1,
    },
    {
      request: "PATCH that says it is",
      handler: writing({ ...SAME_SHOW, method: "PATCH", idempotent: true }),
      times: 2,
    },
    {
      request: "PUT that says it is not",
      handler: writing({ ...SAME_SHOW, idempotent: false }),
      times: 1,
    },
    {
      request: "POST with a key that says it is not",
      handler: writing({ ...NEW_SHOW, idempotencyKey: "one", idempotent: false }),
      times: 1,
    },
    { request: "read", handler: readShows, times: 2 },
    {
      request: "read with POST",
      handler: (service: HttpClient) => reported(service.read({ ...NEW_SHOW, reply: z.json() })),
      times: 2,
    },
    {
      request: "read that says it is not",
      handler: (service: HttpClient) =>
        reported(service.read({ path: ["next-job"], idempotent: false, reply: z.json() })),
      times: 1,
    },
  ])("$request is sent $times times when a reply is lost", async ({ handler, times }) => {
    hurryTheClock();
    const { url, received } = await inTurn(drop, answering(200));

    const { envelope } = await runWrite(url, handler);

    expect(received).toHaveLength(times);
    expect(envelope).toMatchObject({ ok: times === 2 });
    expect(new Set(received.map((each) => JSON.stringify(each))).size).toBe(1);
  });
});

test("a success after a resend says nothing about it", async () => {
  hurryTheClock();
  const { url, received } = await inTurn(answering(503, {}), answering(200));

  const { envelope, stderr } = await runRead(url, readShows);

  expect(envelope).toMatchObject({ ok: true, data: {}, meta: { warnings: [] } });
  expect(stderr).toBe("");
  expect(received).toHaveLength(2);
});

test("a failure says how often the request was tried", async () => {
  hurryTheClock();
  const { url } = await startService(drop);

  const { envelope } = await runRead(url, readShows);

  expect(envelope).toMatchObject({
    error: { message: `${LOST}. The request was tried 3 times`, outcome: "not_applied" },
  });
});

async function deleteShow(service: HttpClient) {
  const deleted = await service.write({
    method: "DELETE",
    path: ["shows", "1"],
    reply: z.json(),
    refusals: [404],
  });
  if (deleted.ok) return deleted.value;
  if (deleted.reason === "refused") return fail("NOT_FOUND", { message: deleted.message });
  return httpFail(deleted);
}

const startsAPage: RequestListener = (_request, response) => response.end("<html>");

const gone: RequestListener = (_request, response) =>
  response.writeHead(404).end('{"detail":"No Show has the ID 1."}');

describe("a write after a try that may have been carried out", () => {
  const TWICE = "The request was tried 2 times, and an earlier try may have been carried out";

  test("is unknown and no refusal when it is then refused, since it may be the cause", async () => {
    hurryTheClock();
    const { url, received } = await inTurn(drop, gone);

    const { envelope } = await runWrite(url, deleteShow);

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `${LOST}. ${TWICE}, which can be why the last one was refused: No Show has the ID 1.`,
        outcome: "unknown",
        details: { cause: "network" },
      },
    });
    expect(received).toHaveLength(2);
  });

  const UNEXPLAINED = "The Podcast service refused the request (status 409)";

  test.each([
    {
      refusal: "a status that nobody listed",
      body: '{"detail":"Still processing."}',
      refusedAs: 409,
      said: "Still processing.",
    },
    {
      refusal: "a name that nobody listed",
      body: '{"type":"processing","detail":"Still processing."}',
      refusedAs: "processing",
      said: "Still processing.",
    },
    {
      refusal: "a body that cannot be read",
      body: "<html>",
      refusedAs: 409,
      said: UNEXPLAINED,
    },
  ])("is unknown when it is then refused with $refusal", async ({ body, refusedAs, said }) => {
    hurryTheClock();
    const { url, received } = await inTurn(drop, (_request, response) =>
      response.writeHead(409).end(body),
    );
    const refusals: unknown[] = [];

    const { envelope } = await runWrite(url, async (service) => {
      const written = await service.write({ ...SAME_SHOW, reply: z.json(), refusals: [404] });
      if (written.ok || written.reason === "refused") return null;
      if (written.reason === "unavailable") refusals.push(written.refusal);
      return httpFail(written);
    });

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `${LOST}. ${TWICE}, which can be why the last one was refused: ${said}`,
        outcome: "unknown",
      },
    });
    expect(refusals).toEqual([refusedAs]);
    expect(received).toHaveLength(2);
  });

  test.each([
    {
      what: "a refusal that nobody listed, when nothing was carried out before",
      first: answering(429),
      second: answering(409),
      handler: writing(SAME_SHOW),
    },
    {
      what: "a refusal of a read that nobody listed",
      first: drop,
      second: answering(409),
      handler: readShows,
    },
    {
      what: "a good reply that cannot be read",
      first: drop,
      second: startsAPage,
      handler: writing(SAME_SHOW),
    },
  ])("is INTERNAL after $what", async ({ first, second, handler }) => {
    hurryTheClock();
    const { url, received } = await inTurn(first, second);

    const { envelope } = await runWrite(url, handler);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL" } });
    expect(received).toHaveLength(2);
  });

  test.each([
    {
      next: "a 429",
      answer: answering(429, { "retry-after": "9" }),
      code: "RATE_LIMITED",
      message: `The Podcast service is limiting requests and did not carry this one out. ${TWICE}`,
    },
    {
      next: "a 401",
      answer: answering(401),
      code: "AUTH_REQUIRED",
      message: `The Podcast service wants credentials, and this request had none (status 401). ${TWICE}`,
    },
    {
      next: "a redirect",
      answer: answering(307, { location: "/v2" }),
      code: "UNAVAILABLE",
      message: expect.stringMatching(/status 307.*earlier try may.*\. Ask the user/u) as unknown,
    },
  ])("is still unknown after $next", async ({ answer, code, message }) => {
    hurryTheClock();
    const { url } = await inTurn(drop, answer);

    const { envelope } = await runWrite(url, deleteShow);

    expect(envelope).toMatchObject({ error: { code, message, outcome: "unknown" } });
  });

  test("is unknown when the last one may have been too", async () => {
    hurryTheClock();
    const { url } = await inTurn(answering(429), answering(500));

    const { envelope } = await runWrite(url, deleteShow);

    expect(envelope).toMatchObject({
      error: {
        message:
          "The Podcast service cannot answer now (status 500). The request was tried 3 times, and may or may not have been carried out",
        outcome: "unknown",
      },
    });
  });

  test("is a refusal when nothing was carried out before", async () => {
    const { url } = await inTurn(answering(429), gone);

    const { envelope } = await runWrite(url, deleteShow);

    expect(envelope).toMatchObject({
      error: { code: "NOT_FOUND", message: "No Show has the ID 1.", outcome: "not_applied" },
    });
  });

  test("does not matter to a read, whose refusal stays one", async () => {
    hurryTheClock();
    const { url } = await inTurn(drop, gone);

    const { envelope } = await runRead(url, async (service) => {
      const found = await service.read({ path: ["shows"], reply: z.json(), refusals: [404] });
      if (found.ok) return found.value;
      return found.reason === "refused" ? found.refusal : httpFail(found);
    });

    expect(envelope).toMatchObject({ ok: true, data: 404 });
  });
});

test("each try sends the same request, with its token and its form", async () => {
  hurryTheClock();
  const { url, received } = await inTurn(drop, answering(503), answering(200));
  const token = vi.fn<() => Promise<string>>(async () => "token-ana");
  const form = new FormData();
  form.set("cover", new Blob(["pixels"], { type: "image/png" }), "cover.png");

  await runWrite(url, writing({ method: "PUT", path: ["cover"], body: form }), {
    client: { token },
  });

  expect(received).toHaveLength(3);
  expect(received[0]).toMatchObject({
    headers: { authorization: "Bearer token-ana" },
    body: expect.stringContaining("pixels") as unknown,
  });
  expect(new Set(received.map((each) => JSON.stringify(each))).size).toBe(1);
  expect(token).toHaveBeenCalledTimes(1);
});

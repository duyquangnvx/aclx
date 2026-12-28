import { describe, expect, test } from "vitest";
import { z } from "zod";

import { fail } from "../../index.ts";
import { type HttpClient, httpFail } from "../../http.ts";
import { runRead, startAnswering } from "./tests/service.ts";

const PROCESSING = "https://podcasts.example.com/errors/processing";
const LOCKED = "https://podcasts.example.com/errors/locked";

async function readShow(service: HttpClient) {
  const found = await service.read({
    path: ["shows", "show_tide"],
    reply: z.json(),
    refusals: [404, 409, PROCESSING],
  });
  if (found.ok) return found.value;
  if (found.reason !== "refused") return httpFail(found);
  const { refusal, message } = found;
  return refusal === 404
    ? fail("NOT_FOUND", { message })
    : fail("CONFLICT", { message: `${String(refusal)}: ${message}` });
}

function problem(members: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(members);
}

describe("a Refusal that the request lists", () => {
  test.each([
    {
      by: "its status, with a problem document that names no type",
      status: 404,
      body: problem({ title: "Not Found", detail: "No Show has this ID." }),
      error: { code: "NOT_FOUND", message: "No Show has this ID." },
    },
    {
      by: "its status, with the type about:blank",
      status: 409,
      body: problem({ type: "about:blank", title: "Conflict" }),
      error: { code: "CONFLICT", message: "409: Conflict" },
    },
    {
      by: "its status, with JSON of another form",
      status: 404,
      body: problem({ error: "gone", detail: 7 }),
      error: {
        code: "NOT_FOUND",
        message: "The Podcast service refused the request (status 404)",
      },
    },
    {
      by: "its name, whatever the status",
      status: 422,
      body: problem({ type: PROCESSING, detail: "Wait for the audio." }),
      error: { code: "CONFLICT", message: `${PROCESSING}: Wait for the audio.` },
    },
  ])("is told to the command by $by", async ({ status, body, error }) => {
    const { url } = await startAnswering(status, body);

    const { envelope } = await runRead(url, readShow);

    expect(envelope).toMatchObject({ ok: false, error: { ...error, outcome: "not_applied" } });
  });
});

describe("a refusal that is unexpected ends in INTERNAL", () => {
  test("with a status that the request does not list", async () => {
    const { url } = await startAnswering(403, problem({ detail: "Not yours." }));

    const { envelope, exitCode, thrown } = await runRead(url, readShow);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
    expect(exitCode).toBe(5);
    expect(String(thrown)).toBe(
      `Error: Expected a Refusal that the request lists in reply to GET ${url}/shows/show_tide, got status 403`,
    );
  });

  test("with a name that it does not list, though it lists the status", async () => {
    const { url } = await startAnswering(409, problem({ type: LOCKED }));

    const { envelope, thrown } = await runRead(url, readShow);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
    expect(String(thrown)).toBe(
      `Error: Expected a Refusal that the request lists in reply to GET ${url}/shows/show_tide, got status 409 with the name "${LOCKED}". A named error goes by its name alone: list the name in refusals, or give createHttpClient() a readError that returns no name for it`,
    );
  });

  test.each([
    { body: "HTML, as a wrong URL gives it", bytes: "<h1>Not Found</h1>" },
    { body: "nothing", bytes: "" },
    { body: "JSON that is no object", bytes: "null" },
  ])("with a status that it lists and a body that is $body", async ({ bytes }) => {
    const { url } = await startAnswering(404, bytes);

    const { envelope, thrown } = await runRead(url, readShow);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
    expect(String(thrown)).toBe(
      `Error: Cannot read the reply to GET ${url}/shows/show_tide, status 404. Expected a JSON object such as a problem document (RFC 9457); a wrong URL gives something else, and for a service that does too, give createHttpClient() a readError`,
    );
  });

  test("with a status outside those of HTTP", async () => {
    const { url } = await startAnswering(799);

    const { thrown } = await runRead(url, readShow);

    expect(String(thrown)).toContain("got status 799");
  });
});

describe("a client with an error reader", () => {
  const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
  const readError = (body: Uint8Array) => {
    const { error } = errorSchema.parse(JSON.parse(new TextDecoder().decode(body)));
    return { name: error.code, message: error.message };
  };

  test("lists Refusals by the names that it reads", async () => {
    const { url } = await startAnswering(
      400,
      JSON.stringify({ error: { code: PROCESSING, message: "Not yet." } }),
    );

    const { envelope } = await runRead(url, readShow, { client: { readError } });

    expect(envelope).toMatchObject({
      error: { code: "CONFLICT", message: `${PROCESSING}: Not yet.` },
    });
  });

  test("may go by the status alone, for a service whose errors say nothing", async () => {
    const { url } = await startAnswering(404);

    const { envelope } = await runRead(url, readShow, { client: { readError: () => ({}) } });

    expect(envelope).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  test("ends in INTERNAL when the reader throws", async () => {
    const { url } = await startAnswering(404, "{}");

    const { envelope, thrown } = await runRead(url, readShow, { client: { readError } });

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
    expect(thrown).toMatchObject({
      message: `Cannot read the reply to GET ${url}/shows/show_tide, status 404`,
      cause: expect.any(z.ZodError) as unknown,
    });
  });
});

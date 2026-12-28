import { describe, expect, test } from "vitest";
import { z } from "zod";

import { type HttpClient, httpFail } from "../../http.ts";
import { fail, next } from "../../index.ts";
import { hurryTheClock } from "../../tests/clock.ts";
import {
  type Interrupt,
  runWrite,
  SECURE_URL,
  startAnswering,
  startService,
  startTcp,
  trustTheSecureService,
  useProxy,
  useSecureService,
} from "./tests/service.ts";

const DOUBT = "so the request may or may not have been carried out";

const LOOK = next("status", {});
const CHECK = { command: "pod-yard status", argv: ["pod-yard", "status"] };
const BODY = { title: "Night Trains" };

async function createShow(service: HttpClient) {
  const created = await service.write({
    method: "POST",
    path: ["shows"],
    body: BODY,
    reply: z.object({ id: z.string() }),
    refusals: [404, 409],
  });
  if (created.ok) return created.value;
  if (created.reason !== "refused") return httpFail(created, { command: LOOK });
  const { refusal, message, outcome } = created;
  return fail(refusal === 404 ? "NOT_FOUND" : "CONFLICT", { message, outcome });
}

function unknown(message: unknown, cause: string, strategy = "reconcile") {
  return {
    ok: false,
    error: {
      code: "UNAVAILABLE",
      message,
      outcome: "unknown",
      recovery: { strategy, ...CHECK },
      details: { cause },
    },
  };
}

describe("a write that the service answered without a result", () => {
  test.each([500, 502, 503, 504, 599, 600, 799])("is unknown after %i", async (status) => {
    const { url, received } = await startAnswering(status, "{}");

    const { envelope, exitCode } = await runWrite(url, createShow);

    expect(envelope).toMatchObject(
      unknown(
        `The Podcast service cannot answer now (status ${String(status)}), ${DOUBT}`,
        "upstream",
      ),
    );
    expect(exitCode).toBe(4);
    expect(received).toHaveLength(1);
  });

  test("is unknown after a status below those of HTTP", async () => {
    const url = `http://${await startTcp((socket) =>
      socket.once("data", () => socket.write("HTTP/1.1 099 Odd\r\nContent-Length: 2\r\n\r\n[]")),
    )}`;

    const { envelope } = await runWrite(url, createShow);

    expect(envelope).toMatchObject(
      unknown(`The Podcast service cannot answer now (status 99), ${DOUBT}`, "upstream"),
    );
  });

  test.each([
    { status: 401, code: "AUTH_REQUIRED" },
    { status: 407, code: "UNAVAILABLE" },
    { status: 408, code: "UNAVAILABLE" },
    { status: 429, code: "RATE_LIMITED" },
    { status: 404, code: "NOT_FOUND" },
    { status: 409, code: "CONFLICT" },
    { status: 307, code: "UNAVAILABLE" },
    { status: 308, code: "UNAVAILABLE" },
  ])("is not applied after $status, and suggests no check", async ({ status, code }) => {
    hurryTheClock();
    const { url } = await startAnswering(status, "{}", { location: "/v2/shows" });

    const { envelope } = await runWrite(url, createShow);

    expect(envelope).toMatchObject({ ok: false, error: { code, outcome: "not_applied" } });
    expect(envelope).not.toMatchObject({ error: { recovery: CHECK } });
    expect(JSON.stringify(envelope)).not.toContain(DOUBT);
  });

  test.each([300, 301, 302, 303, 304, 305])(
    "is unknown after a redirect with %i, which may lead to the result",
    async (status) => {
      const { url } = await startAnswering(status, "", { location: "/shows/show_new" });

      const { envelope } = await runWrite(url, createShow);

      expect(envelope).toMatchObject(
        unknown(
          `The Podcast service answered with a redirect to ${url}/shows/show_new (status ${String(status)}), and none is followed, ${DOUBT}. Ask the user to check the URL ${url}`,
          "upstream",
          "manual",
        ),
      );
    },
  );

  test("goes by what the client declares about a status, and only for that one", async () => {
    hurryTheClock();
    const client = { notAppliedStatuses: [503] } as const;
    const busy = await startAnswering(503);
    const broken = await startAnswering(502);

    const declared = await runWrite(busy.url, createShow, { client });
    const other = await runWrite(broken.url, createShow, { client });

    expect(declared.envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message:
          "The Podcast service cannot answer now (status 503). The request was tried 3 times",
        outcome: "not_applied",
      },
    });
    expect(other.envelope).toMatchObject({ error: { code: "UNAVAILABLE", outcome: "unknown" } });
  });
});

describe("a write whose answer nobody can read ends in INTERNAL and unknown", () => {
  test.each([
    { answer: "200 with no JSON", status: 200, body: "<html>" },
    { answer: "201 that does not match the schema", status: 201, body: '{"id":7}' },
    { answer: "204 with no body", status: 204, body: "" },
    { answer: "a refusal that the request does not list", status: 400, body: "{}" },
    { answer: "a refusal that is a page in HTML", status: 404, body: "<html>" },
  ])("after $answer", async ({ status, body }) => {
    const { url } = await startAnswering(status, body);

    const { envelope, exitCode } = await runWrite(url, createShow);

    expect(envelope).toMatchObject({
      error: { code: "INTERNAL", outcome: "unknown", recovery: { strategy: "reconcile" } },
    });
    expect(exitCode).toBe(5);
  });

  test.each([
    { answer: "something that is no HTTP", bytes: "SSH-2.0-OpenSSH_9\r\n" },
    { answer: "a change of the protocol", bytes: "HTTP/1.1 101 Switching Protocols\r\n\r\n" },
  ])("after $answer", async ({ bytes }) => {
    const url = `http://${await startTcp((socket) => socket.once("data", () => socket.write(bytes)))}`;

    const { envelope } = await runWrite(url, createShow);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "unknown" } });
  });
});

describe("a write whose reply was lost is unknown", () => {
  const LOST = "The connection to the Podcast service closed before its reply arrived (ECONNRESET)";

  test("when the connection closes before it", async () => {
    const { url, received } = await startService((request) => request.socket.destroy());

    const { envelope } = await runWrite(url, createShow);

    expect(envelope).toMatchObject(unknown(`${LOST}, ${DOUBT}`, "network"));
    expect(received).toMatchObject([{ body: JSON.stringify(BODY) }]);
  });

  test.each([201, 404])("when the connection closes in the middle of a %i", async (status) => {
    const { url } = await startService((request, response) => {
      response.writeHead(status, { "content-length": "100" });
      response.write("{", () => request.socket.destroy());
    });

    const { envelope } = await runWrite(url, createShow);

    expect(envelope).toMatchObject(unknown(`${LOST}, ${DOUBT}`, "network"));
  });

  test("when a connection that was used before turns out to be closed", async () => {
    let answered = 0;
    const { url, received } = await startService((request, response) => {
      answered += 1;
      if (answered > 1) request.socket.destroy();
      else response.writeHead(201).end('{"id":"show_new"}');
    });

    const { envelope } = await runWrite(url, async (service) => {
      await createShow(service);
      return createShow(service);
    });

    expect(envelope).toMatchObject(unknown(`${LOST}, ${DOUBT}`, "network"));
    expect(received).toHaveLength(2);
  });
});

describe("a write that the limit of the client ends", () => {
  const client = { timeoutMs: 200 };

  test("is unknown when it was sent", async () => {
    const { url, received } = await startService(() => undefined);

    const { envelope } = await runWrite(url, createShow, { client });

    expect(envelope).toMatchObject(
      unknown(`The Podcast service did not reply within 200 ms, ${DOUBT}`, "timeout"),
    );
    expect(received).toHaveLength(1);
  });

  test("is unknown when only a part of a good reply arrived", async () => {
    const { url } = await startService((_request, response) => {
      response.writeHead(201).write("{");
    });

    const { envelope } = await runWrite(url, createShow, { client });

    expect(envelope).toMatchObject(
      unknown(`The Podcast service did not reply within 200 ms, ${DOUBT}`, "timeout"),
    );
  });

  test("is not applied when the connection was never made secure", async () => {
    const url = `https://${await startTcp((socket) => socket.resume())}`;

    const { envelope } = await runWrite(url, createShow, { client });

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `There was no connection to the Podcast service at ${url} within 200 ms`,
        outcome: "not_applied",
      },
    });
  });

  test("is not applied when a proxy opened no tunnel", async () => {
    await useProxy((socket) => socket.resume());

    const { envelope } = await runWrite(SECURE_URL, createShow, { client });

    expect(envelope).toMatchObject({
      error: { code: "UNAVAILABLE", details: { cause: "timeout" }, outcome: "not_applied" },
    });
  });
});

describe("a write that made no connection is not applied", () => {
  test("when the service refuses it", async () => {
    hurryTheClock();
    const { envelope } = await runWrite("http://127.0.0.1:1", createShow);

    expect(envelope).toMatchObject({
      error: { code: "UNAVAILABLE", details: { cause: "network" }, outcome: "not_applied" },
    });
  });

  test.each([403, 407, 502])("when a proxy answers %i for the tunnel", async (status) => {
    hurryTheClock();
    await useProxy((socket) => socket.end(`HTTP/1.1 ${String(status)} No\r\n\r\n`));

    const { envelope } = await runWrite(SECURE_URL, createShow);

    expect(envelope).toMatchObject({
      error: { code: "UNAVAILABLE", details: { cause: "network" }, outcome: "not_applied" },
    });
  });
});

describe("a write over a connection that is not secure", () => {
  test("is not applied when the certificate is not trusted, and sends nothing", async () => {
    const read = await useSecureService(false);

    const { envelope } = await runWrite(SECURE_URL, createShow);

    expect(envelope).toMatchObject({
      error: {
        message: `Cannot make a secure connection to the Podcast service at ${SECURE_URL} (DEPTH_ZERO_SELF_SIGNED_CERT). Ask the user to check the URL and the certificates`,
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
    });
    expect(read).toEqual([]);
  });

  test("is not applied when the service wants a certificate of the client", async () => {
    trustTheSecureService();
    const read = await useSecureService(true);

    const { envelope } = await runWrite(SECURE_URL, createShow);

    expect(envelope).toMatchObject({
      error: {
        message: `Cannot make a secure connection to the Podcast service at ${SECURE_URL} (ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED). Ask the user to check the URL and the certificates`,
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
    });
    expect(read).toEqual([]);
  });

  test("is unknown when it breaks after the request was sent", async () => {
    trustTheSecureService();
    await useSecureService(false, (tunnel) => tunnel.write("no TLS at all\r\n"));

    const { envelope } = await runWrite(SECURE_URL, createShow);

    const message: unknown = expect.stringMatching(
      new RegExp(`\\(ERR_SSL_\\w+\\), ${DOUBT}\\. Ask the user to check the URL`, "u"),
    );
    expect(envelope).toMatchObject(unknown(message, "network", "manual"));
  });
});

describe("a write in a Run that is stopped", () => {
  test("is unknown at --timeout when it was sent", async () => {
    const { url } = await startService(() => undefined);

    const { envelope } = await runWrite(url, createShow, { argv: ["--timeout", "300ms"] });

    expect(envelope).toMatchObject({
      error: {
        code: "DEADLINE_EXCEEDED",
        message: `The limit of --timeout 300ms ran out. The request to the Podcast service was stopped before its reply arrived, ${DOUBT}`,
        outcome: "unknown",
        recovery: { strategy: "reconcile", ...CHECK },
      },
    });
  });

  test("is unknown at an Interrupt when it was sent", async () => {
    const interrupts = Promise.withResolvers<Interrupt>();
    const { url } = await startService(async () => {
      (await interrupts.promise)("SIGINT");
    });

    const { envelope, exitCode } = await runWrite(url, createShow, {
      interrupts: interrupts.resolve,
    });

    expect(envelope).toMatchObject({
      error: {
        code: "CANCELLED",
        outcome: "unknown",
        recovery: { strategy: "reconcile", ...CHECK },
      },
    });
    expect(exitCode).toBe(130);
  });

  test("is not applied when the Interrupt comes before it was sent", async () => {
    const interrupts = Promise.withResolvers<Interrupt>();
    const { url, received } = await startAnswering(201, '{"id":"show_new"}');
    const token = async () => {
      (await interrupts.promise)("SIGTERM");
      return "token-ana";
    };

    const { envelope } = await runWrite(url, createShow, {
      interrupts: interrupts.resolve,
      client: { token },
    });

    expect(envelope).toMatchObject({
      error: {
        code: "CANCELLED",
        message:
          "SIGTERM interrupted the Run. The request to the Podcast service was stopped before it was sent",
        outcome: "not_applied",
      },
    });
    expect(received).toEqual([]);
  });

  test("is not applied when no connection was there yet", async () => {
    const url = `https://${await startTcp((socket) => socket.resume())}`;

    const { envelope } = await runWrite(url, createShow, { argv: ["--timeout", "300ms"] });

    expect(envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied" },
    });
  });
});

test("httpFail puts a message of the command in the place of the client's", async () => {
  const { url } = await startAnswering(502);

  const { envelope } = await runWrite(url, async (service) => {
    const created = await service.write({ method: "POST", path: ["shows"], reply: z.json() });
    if (created.ok) return created.value;
    return httpFail(created, { message: `Look the Show up. ${created.message}` });
  });

  expect(envelope).toMatchObject({
    error: {
      message: `Look the Show up. The Podcast service cannot answer now (status 502), ${DOUBT}`,
      outcome: "unknown",
    },
  });
});

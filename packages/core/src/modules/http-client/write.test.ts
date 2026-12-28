import { Duplex } from "node:stream";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { type HttpClient, httpFail } from "../../http.ts";
import { connectWith } from "../../tests/connections.ts";
import { hurryTheClock } from "../../tests/clock.ts";
import { runRead, runWrite, startAnswering } from "./tests/service.ts";

const NIGHT_TRAINS = { title: "Night Trains", description: 'Sleeper cars,\n"night" & jour férié' };

type WriteRequest = Partial<Omit<Parameters<HttpClient["write"]>[0], "refusals">>;

function writing(request: WriteRequest = {}) {
  return async (service: HttpClient) => {
    const written = await service.write({
      method: "POST",
      path: ["shows"],
      reply: z.json(),
      ...request,
    });
    return written.ok ? written.value : httpFail(written);
  };
}

const OF_A_SOCKET = ["setTimeout", "setKeepAlive", "setNoDelay", "ref", "unref"];

function ignored(): void {}

function oneByOne(): Duplex {
  let read = "";
  const socket = new Duplex({
    read: () => {},
    write: (chunk: Uint8Array, _encoding, written) => {
      read += new TextDecoder().decode(chunk);
      written();
      if (!read.endsWith('"Tides"}')) return;
      read = "";
      socket.push("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{}");
    },
  });
  return Object.assign(socket, Object.fromEntries(OF_A_SOCKET.map((name) => [name, ignored])));
}

describe("write", () => {
  test("sends one body after the other over a connection that takes one piece at a time", async () => {
    let opened = 0;
    connectWith(() => {
      opened += 1;
      return oneByOne();
    });
    const send = writing({ body: { title: "Tides" } });

    const { envelope } = await runWrite(
      "http://podcasts.example.com",
      async (service) => [await send(service), await send(service)],
      { client: { timeoutMs: 1000 } },
    );

    expect(envelope).toMatchObject({ ok: true, data: [{}, {}] });
    expect(opened).toBe(1);
  });

  test("sends its body as JSON and returns what the reply holds", async () => {
    const { url, received } = await startAnswering(201, '{"id":"show_new"}');

    const { envelope } = await runWrite(
      url,
      writing({ body: { ...NIGHT_TRAINS, cover: undefined } }),
    );

    expect(envelope).toMatchObject({ ok: true, data: { id: "show_new" } });
    expect(received).toMatchObject([
      { method: "POST", path: "/shows", headers: { "content-type": "application/json" } },
    ]);
    expect(JSON.parse(received[0]?.body ?? "")).toEqual(NIGHT_TRAINS);
  });

  test.each(["POST", "PUT", "PATCH", "DELETE"] as const)(
    "with %s sends the whole body and its length",
    async (method) => {
      const { url, received } = await startAnswering(200, "null");

      const { exitCode } = await runWrite(url, writing({ method, body: ["é"] }));

      expect(exitCode).toBe(0);
      expect(received).toMatchObject([
        { method, headers: { "content-length": "6" }, body: '["é"]' },
      ]);
    },
  );

  test("may send no body and read an empty reply", async () => {
    const { url, received } = await startAnswering(204);

    const { envelope } = await runWrite(
      url,
      writing({ method: "DELETE", path: ["shows", "show_tide"], reply: () => "deleted" }),
    );

    expect(envelope).toMatchObject({ ok: true, data: "deleted" });
    expect(received).toMatchObject([{ method: "DELETE", path: "/shows/show_tide", body: "" }]);
    expect(received[0]?.headers).not.toHaveProperty("content-type");
  });

  test("sends JSON as the media type that the client's own headers name", async () => {
    const { url, received } = await startAnswering(200, "null");
    const headers = { "Content-Type": "application/vnd.api+json" };

    await runWrite(url, writing({ body: NIGHT_TRAINS }), { client: { headers } });

    expect(received).toMatchObject([{ headers: { "content-type": "application/vnd.api+json" } }]);
  });
});

describe("an Idempotency key", () => {
  test.each([
    { key: "launch-2026-12:01", sent: '"launch-2026-12:01"' },
    { key: String.raw`say"hi"\now`, sent: String.raw`"say\"hi\"\\now"` },
  ])("$key is sent as a string of a structured field", async ({ key, sent }) => {
    const { url, received } = await startAnswering(200, "null");

    await runWrite(url, writing({ idempotencyKey: key }));

    expect(received).toMatchObject([{ headers: { "idempotency-key": sent } }]);
  });

  test("that is undefined sends no header", async () => {
    const { url, received } = await startAnswering(200, "null");

    const { exitCode } = await runWrite(url, writing({ idempotencyKey: undefined }));

    expect(exitCode).toBe(0);
    expect(received[0]?.headers).not.toHaveProperty("idempotency-key");
  });

  test.each(["", "schlüssel", "a\nb"])(
    "%j cannot be sent, so the request is not sent without it",
    async (idempotencyKey) => {
      const { url, received } = await startAnswering(200, "null");

      const { envelope, thrown } = await runWrite(url, writing({ idempotencyKey }));

      expect(envelope).toMatchObject({ error: { code: "INTERNAL" } });
      expect(String(thrown)).toBe(
        "TypeError: A request expected its idempotencyKey to be printable ASCII characters, at least one",
      );
      expect(received).toEqual([]);
    },
  );
});

test("a search that is sent with POST is a read, so its failure changed nothing", async () => {
  hurryTheClock();
  const { url, received } = await startAnswering(502);

  const { envelope } = await runRead(url, async (service) => {
    const found = await service.read({
      method: "POST",
      path: ["search"],
      body: { title: "Tide" },
      reply: z.json(),
    });
    return found.ok ? found.value : httpFail(found);
  });

  expect(received[0]).toMatchObject({ method: "POST", body: '{"title":"Tide"}' });
  expect(envelope).toMatchObject({
    error: {
      code: "UNAVAILABLE",
      message: "The Podcast service cannot answer now (status 502). The request was tried 3 times",
      outcome: "not_applied",
    },
  });
});

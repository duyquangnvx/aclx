import { Buffer } from "node:buffer";
import { openAsBlob } from "node:fs";
import { appendFile, truncate } from "node:fs/promises";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { platform } from "node:os";

import { describe, expect, test } from "vitest";

import { type HttpClient, httpFail } from "../../http.ts";
import { fail } from "../../index.ts";
import { hurryTheClock } from "../../tests/clock.ts";
import { temporaryFile } from "./tests/files.ts";
import { type Interrupt, runWrite, startServer, startService, startTcp } from "./tests/service.ts";

const LARGE = 30_000_000;
const MORE_THAN_IS_SENT_AT_ONCE = 300_000_000;
const DOUBT = "so the request may or may not have been carried out";
const UNREADABLE = "Error: Cannot read a part of the request while sending it";

function uploading(body: Blob | FormData) {
  return async (service: HttpClient) => {
    const sent = await service.write({
      method: "PUT",
      path: ["audio"],
      body,
      reply: () => "stored",
      refusals: [413],
    });
    if (sent.ok) return sent.value;
    if (sent.reason !== "refused") return httpFail(sent);
    return fail("CONFLICT", { message: sent.message, outcome: sent.outcome });
  };
}

function large(): Blob {
  return new Blob([Buffer.alloc(LARGE)]);
}

async function largeFile(): Promise<Blob> {
  const path = await temporaryFile(Buffer.from("tide tables"));
  await truncate(path, LARGE);
  return openAsBlob(path);
}

function inAForm(file: Blob): FormData {
  const form = new FormData();
  form.set("audio", file);
  return form;
}

type Arrived = { readonly bytes: number; readonly isComplete: boolean };

async function arrivalOf(request: IncomingMessage): Promise<Arrived> {
  return new Promise((resolve) => {
    let bytes = 0;
    request
      .on("data", (chunk: Buffer) => {
        bytes += chunk.byteLength;
      })
      .on("error", () => undefined)
      .on("close", () => {
        resolve({ bytes, isComplete: request.complete });
      });
  });
}

describe("a file that changes while it is sent", () => {
  test.each([
    { change: "shrinks", as: "a Blob", apply: async (path: string) => truncate(path, 1000) },
    { change: "grows", as: "a Blob", apply: async (path: string) => appendFile(path, "more") },
    { change: "shrinks", as: "a form", apply: async (path: string) => truncate(path, 1000) },
  ])(
    "and $change ends the Run in INTERNAL, and does not arrive whole in $as",
    async ({ as, apply }) => {
      const path = await temporaryFile(Buffer.from("tide tables"));
      await truncate(path, MORE_THAN_IS_SENT_AT_ONCE);
      const arrived = Promise.withResolvers<Arrived>();
      const url = await startServer((request) => {
        void apply(path).then(async () => arrived.resolve(await arrivalOf(request)));
      });
      const audio = await openAsBlob(path);

      const { envelope, thrown } = await runWrite(
        url,
        uploading(as === "a form" ? inAForm(audio) : audio),
      );

      expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "unknown" } });
      expect(String(thrown)).toBe(UNREADABLE);
      const { bytes, isComplete } = await arrived.promise;
      expect(isComplete).toBe(false);
      expect(bytes).toBeLessThan(MORE_THAN_IS_SENT_AT_ONCE);
    },
  );

  test("before it is sent, sends no request", async () => {
    const path = await temporaryFile(Buffer.from("tide tables"));
    const audio = await openAsBlob(path);
    await appendFile(path, "more");
    const { url, received } = await startService((_request, response) => {
      response.writeHead(204).end();
    });

    const { envelope, thrown } = await runWrite(url, uploading(audio));

    expect(envelope).toMatchObject({ error: { code: "INTERNAL" } });
    expect(String(thrown)).toBe(UNREADABLE);
    expect(received).toEqual([]);
  });
});

class OddBlob extends Blob {
  readonly #pull: (controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>) => void;

  constructor(
    pull: (controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>) => void,
  ) {
    super(["tide tables"]);
    this.#pull = pull;
  }

  override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    return new ReadableStream({ pull: this.#pull });
  }
}

describe("a Blob that does not give what it holds", () => {
  test.each([
    {
      how: "fails with the code of a lost connection",
      pull: () => {
        throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
      },
    },
    {
      how: "ends early",
      pull: (controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>) => {
        controller.enqueue(Uint8Array.of(1));
        controller.close();
      },
    },
    {
      how: "goes on after its end",
      pull: (controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>) => {
        controller.enqueue(new Uint8Array(100));
      },
    },
  ])("and $how ends the Run in INTERNAL", async ({ pull }) => {
    const { url, received } = await startService((_request, response) => {
      response.writeHead(204).end();
    });

    const { envelope, thrown } = await runWrite(url, uploading(new OddBlob(pull)));

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "unknown" } });
    expect(String(thrown)).toBe(UNREADABLE);
    expect(received).toEqual([]);
  });
});

const TOO_LARGE = '{"detail":"The recording is larger than 10 MB"}';
const REFUSAL = `HTTP/1.1 413 Content Too Large\r\nContent-Length: ${String(TOO_LARGE.length)}\r\n\r\n${TOO_LARGE}`;
const REFUSED = {
  error: {
    code: "CONFLICT",
    message: "The recording is larger than 10 MB",
    outcome: "not_applied",
  },
};
const UPLOADS_IN_A_ROW = 10;
const ANSWER_ARRIVED_MS = 300;

const SUCCESS = "HTTP/1.1 201 Created\r\nContent-Length: 0\r\n\r\n";
const ON_WINDOWS = platform() === "win32";

async function startAnsweringAfter(
  bytes: number,
  reply: string,
  close: (socket: Socket) => void,
): Promise<string> {
  const address = await startTcp((socket) => {
    let read = 0;
    const count = (chunk: Buffer): void => {
      read += chunk.byteLength;
      if (read < bytes) return;
      socket.off("data", count);
      socket.write(reply, () => {
        close(socket);
      });
    };
    socket.on("data", count);
  });
  return `http://${address}`;
}

describe("a service that answers during the upload", () => {
  const closings = [
    { when: "at once", after: 1 },
    { when: "in the middle", after: 3_000_000 },
  ];

  test.each(closings)("$when and then closes in order is heard", async ({ after }) => {
    const url = await startAnsweringAfter(after, REFUSAL, (socket) => socket.end().resume());

    const { envelope } = await runWrite(url, uploading(large()));

    expect(envelope).toMatchObject(REFUSED);
  });

  test.skipIf(ON_WINDOWS).each(closings)(
    "$when and breaks the connection is heard where the system keeps the answer",
    async ({ after }) => {
      const url = await startAnsweringAfter(after, REFUSAL, (socket) => socket.destroy());
      const body = large();

      for (let sent = 0; sent < UPLOADS_IN_A_ROW; sent += 1) {
        const { envelope } = await runWrite(url, uploading(body));
        expect(envelope).toMatchObject(REFUSED);
      }
    },
  );

  test.skipIf(ON_WINDOWS)(
    "with a success and breaks the connection is heard where the system keeps the answer",
    async () => {
      const url = await startAnsweringAfter(1, SUCCESS, (socket) => socket.destroy());

      const { envelope } = await runWrite(url, uploading(large()));

      expect(envelope).toMatchObject({ ok: true, data: "stored" });
    },
  );

  test("with a refusal and reads no more is heard at once", async () => {
    const url = await startServer((_request, response) => {
      response.writeHead(413).end(TOO_LARGE);
    });

    const { envelope } = await runWrite(url, uploading(large()));

    expect(envelope).toMatchObject(REFUSED);
  });

  test("with a success still gets the whole body", async () => {
    const arrived = Promise.withResolvers<Arrived>();
    const url = await startServer((request, response) => {
      request.once("data", () => response.writeHead(201).end());
      void arrivalOf(request).then(arrived.resolve);
    });

    const { envelope } = await runWrite(url, uploading(large()));

    expect(envelope).toMatchObject({ ok: true, data: "stored" });
    expect(await arrived.promise).toEqual({
      bytes: LARGE,
      isComplete: true,
    });
  });

  test.each([
    { reply: "that ends the connection", head: "HTTP/1.1 201 Created\r\nConnection: close" },
    { reply: "of HTTP/1.0", head: "HTTP/1.0 201 Created" },
  ])("with a success $reply still gets the whole body", async ({ head }) => {
    const arrived = Promise.withResolvers<number>();
    const address = await startTcp((socket) => {
      let bytes = 0;
      socket.once("data", () => socket.write(`${head}\r\nContent-Length: 2\r\n\r\n{}`));
      socket.on("data", (chunk) => {
        bytes += chunk.byteLength;
      });
      socket.once("close", () => {
        arrived.resolve(bytes);
      });
    });

    const { envelope } = await runWrite(`http://${address}`, uploading(await largeFile()), {
      client: { timeoutMs: 3000 },
    });

    expect({ envelope, bytes: await arrived.promise }).toMatchObject({
      envelope: { ok: true, data: "stored" },
      bytes: expect.toSatisfy((bytes: number) => bytes > LARGE) as unknown,
    });
  });

  test("while it reads the rest can send a reply of any length", async () => {
    const url = await startServer((request, response) => {
      request.pipe(response);
    });

    const body = await largeFile();
    const { envelope } = await runWrite(url, async (service) => {
      const echoed = await service.write({
        method: "POST",
        path: ["echo"],
        body,
        reply: ({ byteLength }) => byteLength,
      });
      return echoed.ok ? echoed.value : httpFail(echoed);
    });

    expect(envelope).toMatchObject({ ok: true, data: LARGE });
  });

  test("with a success and reads no more has not got the body at the limit of the client", async () => {
    const url = await startAnsweringAfter(1, SUCCESS, (socket) => socket.pause());

    const { envelope } = await runWrite(url, uploading(await largeFile()), {
      client: { timeoutMs: 500 },
    });

    expect(envelope).toMatchObject({
      error: { code: "UNAVAILABLE", outcome: "unknown", details: { cause: "timeout" } },
    });
  });

  test("with a success on a connection that was used before is waited for no longer", async () => {
    const address = await startTcp((socket) => {
      socket.once("data", () => {
        socket.write(SUCCESS);
        socket.once("data", () => {
          socket.write(SUCCESS);
          socket.pause();
        });
      });
    });
    const upload = uploading(await largeFile());

    const { envelope } = await runWrite(
      `http://${address}`,
      async (service) => {
        await service.write({ method: "DELETE", path: ["audio"], reply: () => null });
        return upload(service);
      },
      { client: { timeoutMs: 500 } },
    );

    expect(envelope).toMatchObject({
      error: { code: "UNAVAILABLE", outcome: "unknown", details: { cause: "timeout" } },
    });
  });

  test("with a success and reads no more has not got the body at an Interrupt", async () => {
    const interrupts = Promise.withResolvers<Interrupt>();
    const url = await startAnsweringAfter(1, SUCCESS, (socket) => {
      socket.pause();
      void interrupts.promise.then((interrupt) => {
        setTimeout(interrupt, ANSWER_ARRIVED_MS, "SIGINT");
      });
    });

    const { envelope } = await runWrite(url, uploading(await largeFile()), {
      interrupts: interrupts.resolve,
    });

    expect(envelope).toMatchObject({ error: { code: "CANCELLED", outcome: "unknown" } });
  });
});

describe("a client", () => {
  test.each([
    { answer: "a success to a body", method: "PUT", status: 201, connections: 1 },
    { answer: "a refusal of a body", method: "PUT", status: 413, connections: 2 },
    { answer: "a refusal without a body", method: "DELETE", status: 413, connections: 1 },
  ] as const)("makes $connections in two requests after $answer", async (exchange) => {
    const ports = new Set<number | undefined>();
    const { url } = await startService((request, response) => {
      ports.add(request.socket.remotePort);
      response.writeHead(exchange.status).end("{}");
    });

    await runWrite(url, async (service) => {
      for (let sent = 0; sent < 2; sent += 1) {
        await service.write({
          method: exchange.method,
          path: ["cover"],
          ...(exchange.method === "PUT" ? { body: new Uint8Array(10) } : {}),
          reply: () => null,
          refusals: [413],
        });
      }
      return null;
    });

    expect(ports.size).toBe(exchange.connections);
  });
});

test("an upload is unknown when the connection closes in the middle of it", async () => {
  hurryTheClock();
  const url = await startServer((request) => {
    request.once("data", () => request.socket.destroy());
  });

  const { envelope } = await runWrite(url, uploading(large()));

  expect(envelope).toMatchObject({
    error: {
      code: "UNAVAILABLE",
      message: `The connection to the Podcast service closed before its reply arrived (ECONNRESET). The request was tried 3 times, and may or may not have been carried out`,
      outcome: "unknown",
      details: { cause: "network" },
    },
  });
});

const NEVER: RequestListener = (_request: IncomingMessage, _response: ServerResponse) => undefined;

describe("an upload that nobody waits for any more", () => {
  test.each([
    { phase: "the service reads no more", body: large },
    { phase: "the file gives nothing", body: () => new OddBlob(() => undefined) },
  ])("ends at the limit of the client while $phase", async ({ body }) => {
    const url = await startServer(NEVER);

    const { envelope } = await runWrite(url, uploading(body()), { client: { timeoutMs: 300 } });

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `The Podcast service did not reply within 300 ms, ${DOUBT}`,
        outcome: "unknown",
        details: { cause: "timeout" },
      },
    });
  });

  test("ends at an Interrupt, and does not arrive whole", async () => {
    const interrupts = Promise.withResolvers<Interrupt>();
    const arrived = Promise.withResolvers<Arrived>();
    const url = await startServer((request) => {
      void interrupts.promise.then(async (interrupt) => {
        interrupt("SIGINT");
        arrived.resolve(await arrivalOf(request));
      });
    });

    let hasGivenAPart = false;
    const body = new OddBlob((controller) => {
      if (!hasGivenAPart) controller.enqueue(Uint8Array.of(1));
      hasGivenAPart = true;
    });

    const { envelope } = await runWrite(url, uploading(body), { interrupts: interrupts.resolve });

    expect(envelope).toMatchObject({ error: { code: "CANCELLED", outcome: "unknown" } });
    expect(await arrived.promise).toMatchObject({ isComplete: false });
  });
});

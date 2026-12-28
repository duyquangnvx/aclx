import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { buffer } from "node:stream/consumers";

import { describe, expect, test } from "vitest";

import { type HttpClient, httpFail } from "../../http.ts";
import { temporaryFile } from "./tests/files.ts";
import { runWrite, startAnswering, startServer } from "./tests/service.ts";

type RequestBody = Parameters<HttpClient["write"]>[0]["body"];

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

function putting(...bodies: readonly RequestBody[]) {
  return async (service: HttpClient) => {
    for (const body of bodies) {
      const sent = await service.write({
        method: "PUT",
        path: ["cover"],
        ...(body === undefined ? {} : { body }),
        reply: () => null,
      });
      if (!sent.ok) return httpFail(sent);
    }
    return null;
  };
}

async function startDigesting(): Promise<{
  readonly url: string;
  readonly digests: readonly string[];
}> {
  const digests: string[] = [];
  const url = await startServer((request, response) => {
    void buffer(request).then((body) => {
      digests.push(digestOf(body));
      response.writeHead(204).end();
    });
  });
  return { url, digests };
}

function digestOf(content: Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

describe("a body of bytes", () => {
  test("is sent as it is, with its length and no media type", async () => {
    const { url, received } = await startAnswering(204);

    const { exitCode } = await runWrite(url, putting(new TextEncoder().encode("é\r\n")));

    expect(exitCode).toBe(0);
    expect(received).toMatchObject([{ body: "é\r\n", headers: { "content-length": "4" } }]);
    expect(received[0]?.headers).not.toHaveProperty("content-type");
    expect(received[0]?.headers).not.toHaveProperty("transfer-encoding");
  });

  test("has the media type of the client's own headers", async () => {
    const { url, received } = await startAnswering(204);
    const client = { headers: { "content-type": "image/png" } };

    await runWrite(url, putting(PNG), { client });

    expect(received).toMatchObject([{ headers: { "content-type": "image/png" } }]);
  });

  test("may be empty", async () => {
    const { url, received } = await startAnswering(204);

    await runWrite(url, putting(new Uint8Array(), new Blob()));

    expect(received).toMatchObject([
      { body: "", headers: { "content-length": "0" } },
      { body: "", headers: { "content-length": "0" } },
    ]);
  });
});

describe("a Blob", () => {
  test("is sent with its length and its own media type, whatever the client's headers say", async () => {
    const { url, received } = await startAnswering(204);
    const client = { headers: { "content-type": "application/vnd.api+json" } };

    await runWrite(url, putting(new Blob(["tide"], { type: "text/plain" })), { client });

    expect(received).toMatchObject([
      { body: "tide", headers: { "content-type": "text/plain", "content-length": "4" } },
    ]);
    expect(received[0]?.headers).not.toHaveProperty("transfer-encoding");
  });

  test("of a file is sent whole, and can be sent again", async () => {
    const recording = Buffer.alloc(1_000_000, "tide tables ");
    const path = await temporaryFile(recording);
    const { url, digests } = await startDigesting();

    const { exitCode } = await runWrite(url, async (service) => {
      const audio = await openAsBlob(path);
      return putting(audio, audio)(service);
    });

    expect(exitCode).toBe(0);
    expect(digests).toEqual([digestOf(recording), digestOf(recording)]);
  });
});

describe("a form", () => {
  test("is sent with the media type of a form, its length and the files in it", async () => {
    const recording = Buffer.alloc(300_000, "tide tables ");
    const path = await temporaryFile(recording);
    const received: { readonly length: string | undefined; readonly form: FormData }[] = [];
    const url = await startServer((request, response) => {
      const { "content-type": type = "", "content-length": length } = request.headers;
      void buffer(request)
        .then(async (body) => new Response(body, { headers: { "content-type": type } }).formData())
        .then((form) => {
          received.push({ length, form });
          response.writeHead(204).end();
        });
    });
    const client = { headers: { "content-type": "application/vnd.api+json" } };

    const { exitCode } = await runWrite(
      url,
      async (service) => {
        const form = new FormData();
        form.set("title", "The last ferry");
        form.set("audio", await openAsBlob(path, { type: "audio/mpeg" }), "ferry.mp3");
        return putting(form, form)(service);
      },
      { client },
    );

    expect(exitCode).toBe(0);
    expect(received).toHaveLength(2);
    for (const { length, form } of received) {
      expect(Number(length)).toBeGreaterThan(recording.byteLength);
      expect(form.get("title")).toBe("The last ferry");
      const audio = form.get("audio");
      if (!(audio instanceof File)) throw new Error("Expected the audio to arrive as a file");
      expect(audio).toMatchObject({ name: "ferry.mp3", type: "audio/mpeg" });
      expect(digestOf(await audio.bytes())).toBe(digestOf(recording));
    }
  });

  test("escapes its names and ends its lines as a browser does", async () => {
    const { url, received } = await startAnswering(204);
    const form = new FormData();
    form.append('a "b"\n', "one\ntwo\r\nthree\rfour");
    form.append("file", new Blob(["raw\n"]), 'c"\r\nd.txt');

    await runWrite(url, putting(form));

    const [request] = received;
    const type = String(request?.headers["content-type"]);
    const boundary = /^multipart\/form-data; boundary=(?<boundary>[\w-]{1,70})$/u.exec(type)
      ?.groups?.["boundary"];
    expect(request?.body).toBe(
      [
        `--${String(boundary)}`,
        'Content-Disposition: form-data; name="a %22b%22%0D%0A"',
        "",
        "one\r\ntwo\r\nthree\r\nfour",
        `--${String(boundary)}`,
        'Content-Disposition: form-data; name="file"; filename="c%22%0D%0Ad.txt"',
        "Content-Type: application/octet-stream",
        "",
        "raw\n",
        `--${String(boundary)}--`,
        "",
      ].join("\r\n"),
    );
    expect(request?.headers).toMatchObject({
      "content-length": String(request?.body.length),
    });
    expect(request?.headers).not.toHaveProperty("transfer-encoding");
  });
});

import { connect } from "node:net";

import { describe, expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { type HttpClient, httpFail } from "../../http.ts";
import { hurryTheClock } from "../../tests/clock.ts";
import {
  type Interrupt,
  runRead,
  runWrite,
  startAnswering,
  startService,
  startTcp,
  useProxy,
} from "./tests/service.ts";

const TRIED = "The request was tried 3 times";

async function readShows(service: HttpClient) {
  const found = await service.read({ path: ["shows"], reply: z.json() });
  return found.ok ? found.value : httpFail(found);
}

function unavailable(message: string, strategy = "retry", cause = "network") {
  return {
    ok: false,
    error: {
      code: "UNAVAILABLE",
      message,
      outcome: "not_applied",
      recovery: { strategy },
      details: { cause },
    },
  };
}

describe("without a connection", () => {
  test("is UNAVAILABLE and names the address", async () => {
    hurryTheClock();
    const { envelope, exitCode } = await runRead("http://127.0.0.1:1/api", readShows);

    expect(envelope).toMatchObject(
      unavailable(
        `Cannot connect to the Podcast service at http://127.0.0.1:1/api (ECONNREFUSED at 127.0.0.1:1). ${TRIED}`,
      ),
    );
    expect(exitCode).toBe(4);
  });

  test.each(["http", "https"])(
    "is one that was not made when the system refuses at once to open it for %s",
    async (scheme) => {
      hurryTheClock();
      const url = `${scheme}://255.255.255.255`;

      const { envelope } = await runWrite(url, async (service) => {
        const written = await service.write({ method: "POST", path: ["shows"], reply: z.json() });
        return written.ok ? written.value : httpFail(written);
      });

      expect(envelope).toMatchObject({
        error: {
          code: "UNAVAILABLE",
          outcome: "not_applied",
          recovery: { strategy: "retry" },
          details: { cause: "network" },
        },
      });
      expect(envelope).toHaveProperty(
        "error.message",
        expect.stringMatching(
          new RegExp(
            `^Cannot connect to the Podcast service at ${url} \\(E[A-Z]+ at 255\\.255\\.255\\.255:\\d+\\)\\. ${TRIED}$`,
            "u",
          ),
        ),
      );
    },
  );

  test("is one that was not made when it closes during the handshake", async () => {
    hurryTheClock();
    const url = `https://${await startTcp((socket) => socket.once("data", () => socket.destroy()))}`;

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject(
      unavailable(`Cannot connect to the Podcast service at ${url} (ECONNRESET). ${TRIED}`),
    );
  });

  test("asks for a person when the service does not speak TLS", async () => {
    const service = await startAnswering(200, "[]");
    const url = service.url.replace("http:", "https:");

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject(
      unavailable(
        `Cannot make a secure connection to the Podcast service at ${url} (EPROTO). Ask the user to check the URL and the certificates`,
        "manual",
      ),
    );
  });
});

describe("behind a proxy", () => {
  test.each([403, 407])("asks for a person when the proxy refuses with %i", async (status) => {
    await useProxy((socket) => socket.end(`HTTP/1.1 ${String(status)} No\r\n\r\n`));

    const { envelope } = await runRead("https://podcasts.example.com", readShows);

    expect(envelope).toMatchObject(
      unavailable(
        `A proxy did not let the request to the Podcast service at https://podcasts.example.com through (status ${String(status)}). Ask the user to check the proxy and what it allows`,
        "manual",
      ),
    );
  });

  test("asks for a person when the service behind the tunnel does not speak TLS", async () => {
    const { url } = await startAnswering(200, "[]");
    const { port } = new URL(url);
    await useProxy((socket) => {
      const service = connect(Number(port), "127.0.0.1", () => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        socket.pipe(service).pipe(socket);
      });
      service.on("error", () => socket.destroy());
    });

    const { envelope } = await runRead("https://podcasts.example.com", readShows);

    expect(envelope).toMatchObject(
      unavailable(
        "Cannot make a secure connection to the Podcast service at https://podcasts.example.com (ERR_SSL_WRONG_VERSION_NUMBER). Ask the user to check the URL and the certificates",
        "manual",
      ),
    );
  });

  test("is not connected when the proxy opens no tunnel", async () => {
    hurryTheClock();
    await useProxy((socket) => socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));

    const { envelope } = await runRead("https://podcasts.example.com", readShows);

    expect(envelope).toMatchObject(
      unavailable(
        `Cannot connect to the Podcast service at https://podcasts.example.com (ERR_PROXY_TUNNEL). ${TRIED}`,
      ),
    );
  });
});

function startsAReply(
  _request: unknown,
  response: { writeHead: (status: number) => { write: (text: string) => unknown } },
): void {
  response.writeHead(200).write("[");
}

test("many requests over one connection make Node write no warning", async () => {
  const warnings: Error[] = [];
  const collect = (warning: Error) => warnings.push(warning);
  // oxlint-disable-next-line eslint/no-restricted-globals -- Node reports its warnings on `process` alone.
  const node = process;
  node.on("warning", collect);
  onTestFinished(() => void node.off("warning", collect));
  const { url, received } = await startAnswering(200, "[]");

  await runRead(url, async (service) => {
    for (let sent = 0; sent < 15; sent += 1) {
      await readShows(service);
    }
    return null;
  });

  expect(received).toHaveLength(15);
  expect(warnings).toEqual([]);
});

test("a status below those of HTTP is UNAVAILABLE", async () => {
  hurryTheClock();
  const url = `http://${await startTcp((socket) =>
    socket.on("data", () => socket.write("HTTP/1.1 099 Odd\r\nContent-Length: 2\r\n\r\n[]")),
  )}`;

  const { envelope } = await runRead(url, readShows);

  expect(envelope).toMatchObject(
    unavailable(`The Podcast service cannot answer now (status 99). ${TRIED}`, "retry", "upstream"),
  );
});

describe("a reply that does not come", () => {
  test("ends in INTERNAL when the service changes the protocol instead", async () => {
    const url = `http://${await startTcp((socket) =>
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\nUpgrade: websocket\r\n\r\n",
      ),
    )}`;

    const { envelope, thrown } = await runRead(url, readShows);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
    expect(String(thrown)).toBe(`Error: Cannot read the reply to GET ${url}/shows as HTTP`);
  });

  test("ends in INTERNAL when the service names no protocol that it changes to", async () => {
    const url = `http://${await startTcp((socket) =>
      socket.write("HTTP/1.1 101 Switching Protocols\r\n\r\n"),
    )}`;

    const { envelope, thrown } = await runRead(url, readShows);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
    expect(String(thrown)).toContain("got status 101");
  });

  test("ends at the limit of the client while the connection is made secure", async () => {
    const url = `https://${await startTcp(() => undefined)}`;

    const { envelope } = await runRead(url, readShows, { client: { timeoutMs: 200 } });

    expect(envelope).toMatchObject(
      unavailable(
        `There was no connection to the Podcast service at ${url} within 200 ms`,
        "retry",
        "timeout",
      ),
    );
  });

  test("is lost when the connection closes before it", async () => {
    hurryTheClock();
    const { url } = await startService((request) => request.socket.destroy());

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject(
      unavailable(
        `The connection to the Podcast service closed before its reply arrived (ECONNRESET). ${TRIED}`,
      ),
    );
  });

  test("is lost when the connection closes in the middle of it", async () => {
    hurryTheClock();
    const { url } = await startService((request, response) => {
      response.writeHead(200, { "content-length": "100" });
      response.write("[", () => request.socket.destroy());
    });

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject(
      unavailable(
        `The connection to the Podcast service closed before its reply arrived (ECONNRESET). ${TRIED}`,
      ),
    );
  });

  test.each([
    { reply: "nothing", answer: () => undefined },
    { reply: "only a part", answer: startsAReply },
  ])("ends at the limit of the client after $reply", async ({ answer }) => {
    const { url } = await startService(answer);

    const { envelope } = await runRead(url, readShows, { client: { timeoutMs: 200 } });

    expect(envelope).toMatchObject(
      unavailable("The Podcast service did not reply within 200 ms", "retry", "timeout"),
    );
  });

  test("ends in INTERNAL when it is no HTTP", async () => {
    const url = `http://${await startTcp((socket) => socket.write("SSH-2.0-OpenSSH_9\r\n"))}`;

    const { envelope, thrown } = await runRead(url, readShows);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
    expect(String(thrown)).toBe(`Error: Cannot read the reply to GET ${url}/shows as HTTP`);
  });
});

describe("a stopped Run", () => {
  test("ends the request at --timeout", async () => {
    const { url } = await startService(() => undefined);

    const { envelope } = await runRead(url, readShows, { argv: ["--timeout", "300ms"] });

    expect(envelope).toMatchObject({
      error: {
        code: "DEADLINE_EXCEEDED",
        message:
          "The limit of --timeout 300ms ran out. The request to the Podcast service was stopped before its reply arrived",
        outcome: "not_applied",
      },
    });
  });

  test("ends the request at an Interrupt", async () => {
    const interrupts = Promise.withResolvers<Interrupt>();
    const { url } = await startService(async () => {
      (await interrupts.promise)("SIGINT");
    });

    const { envelope, exitCode } = await runRead(url, readShows, {
      interrupts: interrupts.resolve,
    });

    expect(envelope).toMatchObject({
      error: {
        code: "CANCELLED",
        message:
          "SIGINT interrupted the Run. The request to the Podcast service was stopped before its reply arrived",
        outcome: "not_applied",
      },
    });
    expect(exitCode).toBe(130);
  });

  test.each([
    { token: "comes after all", rejects: false },
    { token: "is not given any more", rejects: true },
  ])("sends nothing when the token $token", async ({ rejects }) => {
    const interrupts = Promise.withResolvers<Interrupt>();
    const { url, received } = await startAnswering(200, "[]");

    const { envelope } = await runRead(url, readShows, {
      interrupts: interrupts.resolve,
      client: {
        token: async () => {
          (await interrupts.promise)("SIGTERM");
          if (rejects) throw new Error("The Run is over");
          return "token-ana";
        },
      },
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
});

test("an error of the token function reaches the framework as it is", async () => {
  const { url, received } = await startAnswering(200, "[]");
  const error = new Error("The keychain is locked");

  const { thrown } = await runRead(url, readShows, {
    client: { token: async () => Promise.reject(error) },
  });

  expect(thrown).toBe(error);
  expect(received).toEqual([]);
});

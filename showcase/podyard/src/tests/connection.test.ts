import https from "node:https";
import { createServer, type Socket } from "node:net";
import { getCACertificates, setDefaultCACertificates } from "node:tls";

import { describe, expect, onTestFinished, test } from "vitest";

import { selfSignedCertificate } from "./certificate.ts";
import { CLOSED, hurryTheClock, MAYBE, SLOW_TEST_MS, TIMEOUT_ENV, TRIED } from "./faults.ts";
import { listenLocally, startStandIn } from "./stand-in.ts";
import { META, start } from "./start.ts";

const NIGHT_TRAINS = { title: "Night Trains", description: "Stories from sleeper cars" };

const NEW_SHOW = {
  id: "show_new",
  ...NIGHT_TRAINS,
  followerCount: 0,
  createdAt: "2026-04-05T06:30:00.000Z",
};

const LOOK_IT_UP = {
  strategy: "reconcile",
  command: "podyard show get 'Night Trains'",
  argv: ["podyard", "show", "get", "Night Trains"],
};

function trust(certificate: string): void {
  const usual = getCACertificates("default");
  onTestFinished(() => setDefaultCACertificates(usual));
  setDefaultCACertificates([...usual, certificate]);
}

async function startTcp(answer: (socket: Socket) => void): Promise<string> {
  return listenLocally(
    createServer((socket) => {
      socket.on("error", () => socket.destroy());
      answer(socket);
    }),
  );
}

describe("podyard when the connection cannot be made secure", () => {
  test.each([
    { command: "show create", input: NIGHT_TRAINS },
    { command: "show list", input: {} },
  ] as const)(
    "$command sends nothing to a service whose certificate is not trusted, and asks for a person",
    async ({ command, input }) => {
      let requests = 0;
      const server = https.createServer(selfSignedCertificate(), () => {
        requests += 1;
      });
      const url = `https://${await listenLocally(server)}`;
      const { podyard } = await start({ env: { PODYARD_URL: url } });

      const { envelope, exitCode } = await podyard.run(command, input);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `Cannot make a secure connection to the Podcast service at ${url} (DEPTH_ZERO_SELF_SIGNED_CERT). Ask the user to check the URL and the certificates`,
          outcome: "not_applied",
          recovery: { strategy: "manual" },
          details: { cause: "network" },
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(requests).toBe(0);
    },
  );

  test("asks for a person when the service does not speak TLS", async () => {
    const url = (await startStandIn(() => undefined)).replace("http:", "https:");
    const { podyard } = await start({ env: { PODYARD_URL: url } });

    const { envelope } = await podyard.run("show create", NIGHT_TRAINS);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `Cannot make a secure connection to the Podcast service at ${url} (EPROTO). Ask the user to check the URL and the certificates`,
        outcome: "not_applied",
        recovery: { strategy: "manual" },
        details: { cause: "network" },
      },
      meta: META,
    });
  });

  test("is not applied and advises a retry when the connection closes during the handshake", async () => {
    hurryTheClock();
    const address = await startTcp((socket) => socket.once("data", () => socket.destroy()));
    const { podyard } = await start({ env: { PODYARD_URL: `https://${address}` } });

    const { envelope } = await podyard.run("show create", NIGHT_TRAINS);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `Cannot connect to the Podcast service at https://${address} (ECONNRESET)${TRIED}`,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "network" },
      },
      meta: META,
    });
  });

  test(
    "is not applied when the handshake never ends, since nothing was sent",
    async () => {
      const address = await startTcp((socket) => socket.resume());
      const { podyard } = await start({
        env: { PODYARD_URL: `https://${address}`, ...TIMEOUT_ENV },
      });

      const { envelope } = await podyard.run("show create", NIGHT_TRAINS);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `There was no connection to the Podcast service at https://${address} within 2000 ms`,
          outcome: "not_applied",
          recovery: { strategy: "retry" },
          details: { cause: "timeout" },
        },
        meta: META,
      });
    },
    SLOW_TEST_MS,
  );
});

describe("podyard over a secure connection to a service whose certificate is trusted", () => {
  test("creates a Show", async () => {
    const certificate = selfSignedCertificate();
    trust(certificate.cert);
    const server = https.createServer(certificate, (request, response) => {
      request.resume().on("end", () => response.writeHead(201).end(JSON.stringify(NEW_SHOW)));
    });
    const { podyard } = await start({
      env: { PODYARD_URL: `https://${await listenLocally(server)}` },
    });

    const { envelope } = await podyard.run("show create", NIGHT_TRAINS);

    expect(envelope).toEqual({ ok: true, data: NEW_SHOW, meta: META });
  });

  test.each([
    { connection: "a new connection", answeredBefore: 0 },
    { connection: "a connection used before", answeredBefore: 1 },
  ])("is unknown when the reply is lost on $connection", async ({ answeredBefore }) => {
    const certificate = selfSignedCertificate();
    trust(certificate.cert);
    let requests = 0;
    let connections = 0;
    const server = https.createServer(certificate, (request, response) => {
      requests += 1;
      if (requests > answeredBefore) request.socket.destroy();
      else response.end(JSON.stringify({ items: [], nextCursor: null }));
    });
    server.on("secureConnection", () => {
      connections += 1;
    });
    const { podyard } = await start({
      env: { PODYARD_URL: `https://${await listenLocally(server)}` },
    });
    for (let answered = 0; answered < answeredBefore; answered += 1) {
      await podyard.run("show list");
    }

    const { envelope } = await podyard.run("show create", NIGHT_TRAINS);

    expect(connections).toBe(1);
    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: expect.stringContaining(`${CLOSED}${MAYBE}`) as unknown,
        outcome: "unknown",
        recovery: LOOK_IT_UP,
        details: { cause: "network" },
      },
      meta: META,
    });
  });
});

test("a read is not applied when its reply is lost on a secure connection", async () => {
  hurryTheClock();
  const certificate = selfSignedCertificate();
  trust(certificate.cert);
  const server = https.createServer(certificate, (request) => request.socket.destroy());
  const { podyard } = await start({
    env: { PODYARD_URL: `https://${await listenLocally(server)}` },
  });

  const { envelope } = await podyard.run("show list");

  expect(envelope).toMatchObject({
    error: { code: "UNAVAILABLE", message: `${CLOSED}${TRIED}`, outcome: "not_applied" },
  });
});

test("podyard asks for a person when the service has moved, and names the new address", async () => {
  let requests = 0;
  const moved = await startStandIn((_request, response) => {
    requests += 1;
    response.end(JSON.stringify({ items: [], nextCursor: null }));
  });
  const url = await startStandIn((request, response) => {
    response.writeHead(308, { location: `${moved}${request.url ?? ""}` }).end();
  });
  const { podyard } = await start({ env: { PODYARD_URL: url } });

  const { envelope, exitCode } = await podyard.run("show list");

  expect(envelope).toEqual({
    ok: false,
    error: {
      code: "UNAVAILABLE",
      message: `The Podcast service answered with a redirect to ${moved}/shows (status 308), and none is followed. Ask the user to check the URL ${url}`,
      outcome: "not_applied",
      recovery: { strategy: "manual" },
      details: { cause: "upstream" },
    },
    meta: META,
  });
  expect(exitCode).toBe(4);
  expect(requests).toBe(0);
});

describe("podyard when the reply is not HTTP", () => {
  test.each([
    {
      command: "show create",
      input: NIGHT_TRAINS,
      outcome: "unknown",
      strategy: "reconcile",
    },
    { command: "show list", input: {}, outcome: "not_applied", strategy: "none" },
  ] as const)(
    "$command fails as INTERNAL and $outcome, as after any reply it cannot read",
    async ({ command, input, outcome, strategy }) => {
      const address = await startTcp((socket) => socket.write("SSH-2.0-OpenSSH_9\r\n"));
      const { podyard } = await start({ env: { PODYARD_URL: `http://${address}` } });

      const { envelope, exitCode, thrown } = await podyard.run(command, input);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "INTERNAL",
          message: `Unexpected error in ${command}`,
          outcome,
          recovery: { strategy },
        },
        meta: META,
      });
      expect(exitCode).toBe(5);
      expect(String(thrown)).toMatch(/^Error: Cannot read the reply to .+ as HTTP$/u);
    },
  );
});

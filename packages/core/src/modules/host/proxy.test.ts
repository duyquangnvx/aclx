import { Buffer } from "node:buffer";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";
import { createServer as createTlsServer } from "node:tls";

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { z } from "zod";

import { buildFixture } from "./tests/build-fixture.ts";
import {
  CERTIFICATE,
  IDENTITY,
  listen,
  startProxy,
  startService,
  THROUGH_THE_PROXY,
} from "./tests/proxy-server.ts";
import { FINISH, waitingCli } from "./tests/sign-in-cli.ts";
import { startSignInServer } from "./tests/sign-in-server.ts";
import { ROOM_FOR_A_LOADED_MACHINE, startFixture } from "./tests/start-fixture.ts";

const NO_PROXY_VARIABLES = {
  HTTP_PROXY: "",
  HTTPS_PROXY: "",
  NO_PROXY: "",
  NODE_USE_ENV_PROXY: "",
};

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

type Ran = { readonly output: string; readonly envelope: unknown };

async function ran(
  argv: readonly string[],
  variables: Readonly<Record<string, string>>,
): Promise<Ran> {
  const child = startFixture(built, argv, { ...NO_PROXY_VARIABLES, ...variables });
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  const [last = ""] = `${stderr}${stdout}`.trimEnd().split("\n").slice(-1);
  return { output: `${stdout}${stderr}`, envelope: JSON.parse(last) as unknown };
}

const ON_WINDOWS = process.platform === "win32";
const CLIENTS = ["fetch", "http"] as const;

describe("a proxy in the environment", ROOM_FOR_A_LOADED_MACHINE, () => {
  test.for(CLIENTS)("takes the requests of the app with %s", async (client) => {
    const proxy = await startProxy();
    const variables = {
      HTTP_PROXY: proxy.url,
      HTTPS_PROXY: proxy.url,
      NODE_EXTRA_CA_CERTS: CERTIFICATE,
    };

    const plain = await ran(["asks", "http://service.example/", "--with", client], variables);
    const secure = await ran(["asks", "https://service.example/", "--with", client], variables);

    expect(plain.envelope).toMatchObject({ ok: true, data: { reply: THROUGH_THE_PROXY } });
    expect(secure.envelope).toMatchObject({ ok: true, data: { reply: THROUGH_THE_PROXY } });
    expect(proxy.asked).toEqual(["service.example", "service.example"]);
  });

  test("takes the requests of the HTTP client", async () => {
    const proxy = await startProxy();
    const variables = {
      HTTP_PROXY: proxy.url,
      HTTPS_PROXY: proxy.url,
      NODE_EXTRA_CA_CERTS: CERTIFICATE,
    };

    const plain = await ran(["reads", "http://service.example"], variables);
    const secure = await ran(["reads", "https://service.example"], variables);

    expect(plain.envelope).toMatchObject({ ok: true, data: { reply: THROUGH_THE_PROXY } });
    expect(secure.envelope).toMatchObject({ ok: true, data: { reply: THROUGH_THE_PROXY } });
    expect(proxy.asked).toEqual(["service.example", "service.example"]);
  });

  test.for(CLIENTS)("takes no request to a loopback address with %s", async (client) => {
    const proxy = await startProxy();
    const port = await startService("direct");
    const variables = { HTTP_PROXY: proxy.url, NO_PROXY: "service.example" };

    const direct = await ran(["asks", `http://127.0.0.1:${port}/`, "--with", client], variables);
    await ran(["asks", `http://localhost:${port}/`, "--with", client], variables);
    await ran(["asks", `http://[::1]:${port}/`, "--with", client], variables);
    await ran(["asks", `http://pods.localhost:${port}/`, "--with", client], variables);

    expect(direct.envelope).toMatchObject({ ok: true, data: { reply: "direct" } });
    expect(proxy.asked).toEqual([]);
  });

  test.for(CLIENTS)("that Node applies by itself spares loopback with %s", async (client) => {
    const proxy = await startProxy();
    const port = await startService("direct");
    const variables = { HTTP_PROXY: proxy.url, HTTPS_PROXY: proxy.url, NODE_USE_ENV_PROXY: "1" };

    const { envelope } = await ran(
      ["asks", `http://127.0.0.1:${port}/`, "--with", client],
      variables,
    );

    expect(envelope).toMatchObject({ ok: true, data: { reply: "direct" } });
    expect(proxy.asked).toEqual([]);
  });

  test.for(
    CLIENTS.flatMap((client) =>
      [
        "service.example",
        "other.example, service.example",
        "other.example service.example",
        ".example",
        "*",
        "other.example,*",
      ].map((hosts) => ({ client, hosts })),
    ),
  )("spares the hosts of NO_PROXY '$hosts' with $client", async ({ client, hosts }) => {
    const proxy = await startProxy();

    const { envelope } = await ran(["asks", "http://service.example/", "--with", client], {
      HTTP_PROXY: proxy.url,
      NO_PROXY: hosts,
    });

    expect(envelope).toMatchObject({ ok: false });
    expect(proxy.asked).toEqual([]);
  });

  test.skipIf(ON_WINDOWS)("is the one of the lower-case variable when both are set", async () => {
    const [proxy, other] = [await startProxy(), await startProxy()];

    await ran(["asks", "http://service.example/"], {
      http_proxy: proxy.url,
      HTTP_PROXY: other.url,
      no_proxy: "other.example",
      NO_PROXY: "service.example",
    });

    expect(proxy.asked).toEqual(["service.example"]);
    expect(other.asked).toEqual([]);
  });

  test("counts as not set when it is blank, beside one that is used", async () => {
    const proxy = await startProxy();
    const port = await startService("direct");
    const [http, https] = [`http://127.0.0.1:${port}/`, "https://service.example/"];
    const variables = { NODE_EXTRA_CA_CERTS: CERTIFICATE, HTTPS_PROXY: proxy.url };

    const plain = await ran(["asks", http], { ...variables, HTTP_PROXY: "  " });
    const secure = await ran(["asks", https], { ...variables, HTTP_PROXY: "  " });

    expect(plain.envelope).toMatchObject({ ok: true, data: { reply: "direct" } });
    expect(secure.envelope).toMatchObject({ ok: true, data: { reply: THROUGH_THE_PROXY } });
  });

  test("is not looked at when NO_PROXY spares every host", async () => {
    const { envelope } = await ran(["greet"], { HTTPS_PROXY: "nowhere", NO_PROXY: "*" });

    expect(envelope).toMatchObject({ ok: true });
  });
});

type Silence = { readonly proxy: string; readonly scheme: string; readonly answer: string };

const SILENT: readonly Silence[] = [
  { proxy: "that never answers", scheme: "http", answer: "" },
  { proxy: "whose tunnel is silent", scheme: "http", answer: "HTTP/1.1 200 OK\r\n\r\n" },
  { proxy: "that never answers in TLS", scheme: "https", answer: "" },
];

async function startSilentProxy({ scheme, answer }: Silence): Promise<string> {
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.once("data", () => socket.write(answer));
  });
  return `${scheme}://127.0.0.1:${await listen(server)}`;
}

describe("the HTTP client behind a proxy", ROOM_FOR_A_LOADED_MACHINE, () => {
  test.for(SILENT)("ends the process at its limit with one $proxy", async (silence) => {
    const variables = { HTTPS_PROXY: await startSilentProxy(silence) };

    const { envelope } = await ran(
      ["reads", "https://service.example", "--timeout-ms", "300"],
      variables,
    );

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: "There was no connection to the service at https://service.example within 300 ms",
        outcome: "not_applied",
        details: { cause: "timeout" },
      },
    });
  });

  test.for(SILENT)("ends the process at --timeout with one $proxy", async (silence) => {
    const variables = { HTTPS_PROXY: await startSilentProxy(silence) };

    const { envelope } = await ran(
      ["reads", "https://service.example", "--timeout", "1s"],
      variables,
    );

    expect(envelope).toMatchObject({
      error: {
        code: "DEADLINE_EXCEEDED",
        message:
          "The limit of --timeout 1s ran out. The request to the service was stopped before it was sent",
        outcome: "not_applied",
      },
    });
  });

  test.for(["http", "https"])("names the proxy that it cannot reach for %s", async (scheme) => {
    const variables = { HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1" };

    const { envelope } = await ran(["reads", `${scheme}://service.example`], variables);

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `Cannot connect to the service at ${scheme}://service.example (ECONNREFUSED at 127.0.0.1:1). The request was tried 3 times`,
        recovery: { strategy: "retry" },
      },
    });
  });

  test("names the host of a proxy that has no address", async () => {
    const variables = { HTTPS_PROXY: "http://proxy.invalid:3128" };

    const { envelope } = await ran(["reads", "https://service.example"], variables);

    expect(envelope).toMatchObject({
      error: {
        message: expect.stringMatching(
          /\((?:ENOTFOUND|EAI_AGAIN) for proxy\.invalid\)\. The request was tried 3 times$/v,
        ) as unknown,
      },
    });
  });

  test("asks for a person when it does not trust the proxy of a request without TLS", async () => {
    const port = await listen(createTlsServer(IDENTITY));

    const { envelope } = await ran(["reads", "http://service.example"], {
      HTTP_PROXY: `https://127.0.0.1:${port}`,
    });

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message:
          "Cannot make a secure connection to the service at http://service.example (DEPTH_ZERO_SELF_SIGNED_CERT). Ask the user to check the URL and the certificates",
        recovery: { strategy: "manual" },
      },
    });
  });

  test("asks for a person when the service wants a certificate of the client", async () => {
    const service = createTlsServer({
      ...IDENTITY,
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: "TLSv1.3",
    });
    const proxy = await startProxy(await listen(service));

    const { envelope } = await ran(["reads", "https://service.example:8443"], {
      HTTPS_PROXY: proxy.url,
      NODE_EXTRA_CA_CERTS: CERTIFICATE,
    });

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message:
          "Cannot make a secure connection to the service at https://service.example:8443 (ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED). Ask the user to check the URL and the certificates",
        recovery: { strategy: "manual" },
      },
    });
  });
});

const CREDENTIALS = [
  { written: "ana:hunter%402", parts: ["hunter"] },
  { written: "ana:p%40s|word9", parts: ["word9"] },
  { written: "ana:pä%40word9", parts: ["word9"] },
  { written: "ana:first8\nword9", parts: ["first8", "word9"] },
  { written: "ana:first8@word9", parts: ["first8", "word9"] },
  { written: "token8", parts: ["token8"] },
];

describe("the credentials of a proxy", ROOM_FOR_A_LOADED_MACHINE, () => {
  test.for(CREDENTIALS)(
    "are hidden in what --debug prints: $written",
    async ({ written, parts }) => {
      const address = `http://${written}@127.0.0.1:1`;
      const { username, password } = new URL(address);
      const inHeader = [username, password].map((part) => decodeURIComponent(part)).join(":");

      const { output } = await ran(["asks", "http://service.example/", "--debug"], {
        HTTP_PROXY: address,
      });

      expect(output).toContain("no reply through http://");
      expect(output).toContain("***");
      for (const part of parts) expect(output).not.toContain(part);
      expect(output).not.toContain(Buffer.from(inHeader).toString("base64"));
    },
  );

  test("change neither a suggested command nor an issue that holds the same text", async () => {
    const variables = { HTTPS_PROXY: "http://build@127.0.0.1:1" };

    const suggested = await ran(["refers", "build-tools", "next"], variables);
    const refused = await ran(["refers", "build-tools", "issue"], variables);

    expect(suggested.envelope).toMatchObject({
      error: { recovery: { command: "fixture echo build-tools" } },
      meta: { warnings: [] },
    });
    expect(refused.envelope).toMatchObject({
      error: { issues: [{ message: "argument <title>: build-tools is taken" }] },
    });
  });
});

const UNUSABLE = [
  "not a url",
  "proxy.example:8080",
  "ana:hunter2@proxy.example:8080",
  "http://ana:hunter2@proxy.example:99999",
  "http://ana:hunter2%ZZ@proxy.example:8080",
  "socks5://ana:hunter2@proxy.example:1080",
];

describe("a proxy address that cannot be used", ROOM_FOR_A_LOADED_MACHINE, () => {
  test.for(UNUSABLE)("ends the Run before it starts and stays unnamed: %s", async (address) => {
    const { envelope, output } = await ran(["greet", "--debug"], { HTTPS_PROXY: address });

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringMatching(/ HTTPS_PROXY /iv) as unknown,
        outcome: "not_started",
        recovery: { strategy: "manual" },
      },
    });
    expect(output).not.toContain(address);
    expect(output).not.toContain("hunter2");
  });

  test.each([[["self", "auth", "login"]], [FINISH], [["self", "auth", "logout"]]])(
    "ends %j too",
    async (argv) => {
      const { envelope } = await ran(argv, { FIXTURE_AUTH: "is declared", HTTP_PROXY: "nowhere" });

      expect(envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringMatching(/ HTTP_PROXY /iv) as unknown,
        },
      });
    },
  );

  test("leaves a command of the framework alone that sends nothing", async () => {
    const { envelope } = await ran(["self", "skills", "status"], { HTTP_PROXY: "nowhere" });

    expect(envelope).toMatchObject({ ok: true });
  });
});

const EXPIRED_AT_ONCE = { afterMs: 0, expiresInSeconds: 0.001 };
const SIGN_IN_SERVER = "https://sign-in.example";
const SIGNED_IN = { ok: true, data: { profile: "default" } };

const TIME_TO_LISTEN_MS = 30_000;
const LONGEST_LOGIN_MS = 30_000;

async function untilOpen({ hostname, port }: URL): Promise<void> {
  await vi.waitFor(
    async () => {
      const socket = connect(Number(port), hostname);
      await once(socket, "connect");
      socket.destroy();
    },
    { timeout: TIME_TO_LISTEN_MS },
  );
}

const waitingSchema = z.object({ data: z.object({ link: z.string() }) });

describe("signing in through a proxy", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("reaches the server for login, finish and a renewal", async () => {
    const server = await startSignInServer(
      () => EXPIRED_AT_ONCE,
      undefined,
      undefined,
      SIGN_IN_SERVER,
    );
    const proxy = await startProxy(server.port);
    const { run } = await waitingCli(built, server, undefined, {
      ...NO_PROXY_VARIABLES,
      HTTPS_PROXY: proxy.url,
      NODE_EXTRA_CA_CERTS: CERTIFICATE,
    });

    const finished = await run(FINISH);
    const renewed = await run(["greet"]);

    expect(finished.envelope).toMatchObject(SIGNED_IN);
    expect(renewed.envelope).toMatchObject({ ok: true, data: { message: "hello" } });
    expect(server.renewals()).toBe(1);
    expect(new Set(proxy.asked)).toEqual(new Set(["sign-in.example"]));
  });

  test.for(SILENT)("ends login at --timeout with one $proxy", async (silence) => {
    const variables = {
      FIXTURE_AUTH: "is declared",
      FIXTURE_URL: SIGN_IN_SERVER,
      FIXTURE_CONFIG_DIR: join(built, "config"),
      HTTPS_PROXY: await startSilentProxy(silence),
    };
    const startedAt = performance.now();

    const { envelope } = await ran(["self", "auth", "login", "--timeout", "1s"], variables);

    expect(envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied" },
    });
    expect(performance.now() - startedAt).toBeLessThan(LONGEST_LOGIN_MS);
  });

  test("takes the answer of the browser while a second finish asks for the port of the first", async () => {
    const server = await startSignInServer(
      () => ({ afterMs: 0 }),
      undefined,
      undefined,
      SIGN_IN_SERVER,
    );
    const proxy = await startProxy(server.port);
    const { run } = await waitingCli(built, server, undefined, {
      ...NO_PROXY_VARIABLES,
      FIXTURE_BROWSER: "is offered",
      HTTP_PROXY: proxy.url,
      HTTPS_PROXY: proxy.url,
      NODE_EXTRA_CA_CERTS: CERTIFICATE,
    });
    const { data } = waitingSchema.parse((await run(["self", "auth", "login"])).envelope);
    const { searchParams } = new URL(data.link);
    const back = new URL(searchParams.get("redirect_uri") ?? "");
    back.search = new URLSearchParams({
      code: "approved",
      state: searchParams.get("state") ?? "",
    }).toString();

    const first = run(FINISH);
    await untilOpen(back);
    const second = await run([...FINISH, "--timeout", "5s"]);
    const page = await fetch(back);

    expect(second.envelope).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
    expect(page.status).toBe(200);
    expect((await first).envelope).toMatchObject(SIGNED_IN);
    expect(new Set(proxy.asked)).toEqual(new Set(["sign-in.example"]));
  });
});

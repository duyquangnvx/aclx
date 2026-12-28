import { rmSync } from "node:fs";
import process from "node:process";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { z } from "zod";

import { buildFixture } from "./tests/build-fixture.ts";
import { CERTIFICATE, startProxy, startService, THROUGH_THE_PROXY } from "./tests/proxy-server.ts";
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

  test("has its password hidden in what --debug prints", async () => {
    const { output } = await ran(["asks", "http://service.example/", "--debug"], {
      HTTP_PROXY: "http://ana:hunter%402@127.0.0.1:1",
    });

    expect(output).toContain("no reply through http://ana:***@127.0.0.1:1, with ***");
    expect(output).not.toContain("hunter");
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

async function untilAnswered(address: URL): Promise<Response> {
  return vi.waitFor(async () => fetch(address), { timeout: TIME_TO_LISTEN_MS });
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

  test("takes the answer of the browser on the loopback address", async () => {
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

    const [{ envelope }, page] = await Promise.all([run(FINISH), untilAnswered(back)]);

    expect(envelope).toMatchObject(SIGNED_IN);
    expect(page.status).toBe(200);
    expect(new Set(proxy.asked)).toEqual(new Set(["sign-in.example"]));
  });
});

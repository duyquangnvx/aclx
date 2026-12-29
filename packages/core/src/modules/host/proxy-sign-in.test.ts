import { once } from "node:events";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { listen } from "../../tests/loopback.ts";
import { buildFixture } from "./tests/build-fixture.ts";
import {
  CERTIFICATE,
  NO_PROXY_VARIABLES,
  SILENT,
  startProxy,
  startSilentProxy,
} from "./tests/proxy-server.ts";
import { FINISH, waitingCli } from "./tests/sign-in-cli.ts";
import { startSignInServer } from "./tests/sign-in-server.ts";
import { ROOM_FOR_A_LOADED_MACHINE, runFixture } from "./tests/start-fixture.ts";

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

const EXPIRED_AT_ONCE = { afterMs: 0, expiresInSeconds: 0.001 };
const SIGN_IN_SERVER = "https://sign-in.example";
const SIGNED_IN = { ok: true, data: { profile: "default" } };

const TIME_TO_LISTEN_MS = 30_000;
const LONGEST_LOGIN_MS = 30_000;
const LONG_ENOUGH_TO_REACH_THE_PROXY = "3s";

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

const LOGIN = ["self", "auth", "login"];
const NOT_THROUGH = `A proxy did not let the request to the sign-in server at ${SIGN_IN_SERVER} through (status 403). Ask the user to check the proxy and what it allows`;
const NOT_SECURE = `Cannot make a secure connection to the sign-in server at ${SIGN_IN_SERVER} (DEPTH_ZERO_SELF_SIGNED_CERT). Ask the user to check the URL and the certificates`;

type Broken = { readonly way: string; readonly refusal?: number; readonly message: string };

const BROKEN: readonly Broken[] = [
  { way: "a proxy that lets nothing through", refusal: 403, message: NOT_THROUGH },
  { way: "a certificate that is not trusted", message: NOT_SECURE },
];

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

  test.for(BROKEN)("asks for a person when it meets $way", async ({ refusal, message }) => {
    const server = await startSignInServer(
      () => EXPIRED_AT_ONCE,
      undefined,
      undefined,
      SIGN_IN_SERVER,
    );
    const working = await startProxy(server.port);
    const broken = await startProxy(server.port, refusal);
    const { address: refusing } = await listen(
      createServer((_request, response) => response.writeHead(401).end("{}")),
    );
    const { run } = await waitingCli(built, server, undefined, {
      ...NO_PROXY_VARIABLES,
      HTTPS_PROXY: working.url,
      NODE_EXTRA_CA_CERTS: CERTIFICATE,
    });
    const inTheWay = {
      HTTPS_PROXY: broken.url,
      ...(refusal === undefined ? { NODE_EXTRA_CA_CERTS: "" } : {}),
    };

    const finish = await run(FINISH, inTheWay);
    await run(FINISH);
    const expired = await run(["greet"], inTheWay);
    const letThrough = await run(["renews", "the-renewal"], inTheWay);
    const renewed = await run(["greet"]);
    const read = ["reads", `http://${refusing}`];
    const refused = await run(read, inTheWay);
    const logout = await run(["self", "auth", "logout", "--yes"], inTheWay);
    const login = await run(LOGIN, inTheWay);

    const error = {
      code: "UNAVAILABLE",
      message,
      outcome: "not_applied",
      recovery: { strategy: "manual" },
      details: { cause: "network" },
    };
    expect(login.envelope).toMatchObject({ error });
    expect(finish.envelope).toMatchObject({ error });
    expect(expired.envelope).toMatchObject({ error: { ...error, outcome: "not_started" } });
    expect(letThrough.envelope).toMatchObject({ error: { ...error, outcome: "unknown" } });
    expect(renewed.envelope).toMatchObject({ ok: true });
    expect(refused.envelope).toMatchObject({ error });
    expect(logout.envelope).toMatchObject({
      ok: true,
      meta: {
        warnings: [
          { code: "REVOKE_FAILED", message: expect.stringContaining(`. ${message}`) as unknown },
        ],
      },
    });
  });

  test.for(SILENT)("ends login at --timeout with one $proxy", async (silence) => {
    const variables = {
      ...NO_PROXY_VARIABLES,
      FIXTURE_AUTH: "is declared",
      FIXTURE_URL: SIGN_IN_SERVER,
      FIXTURE_CONFIG_DIR: join(built, "config"),
      HTTPS_PROXY: await startSilentProxy(silence),
    };
    const startedAt = performance.now();

    const { envelope } = await runFixture(
      built,
      [...LOGIN, "--timeout", LONG_ENOUGH_TO_REACH_THE_PROXY],
      variables,
    );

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
    const { data } = waitingSchema.parse((await run(LOGIN)).envelope);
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

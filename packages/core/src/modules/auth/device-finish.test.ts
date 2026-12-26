import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, test, vi } from "vitest";

import type { Interrupt } from "../host/host.ts";
import { filesIn, tempDir } from "./tests/files.ts";
import {
  type Answer,
  clientAt,
  deviceCli,
  deviceClient,
  FINISH,
  granted,
  LOGIN,
  LOGOUT,
  oauthError,
  recorded,
  secretsIn,
  startProvider,
  until,
  USER_CODE,
} from "./tests/provider.ts";
import { ANA, clientOf } from "./tests/service.ts";

const NOW = Date.UTC(2026, 0, 1);
const LIFETIME_MS = 600_000;

const SHORTLY = [...FINISH, "--timeout", "300ms"];

const SIGN_IN_AGAIN = {
  strategy: "manual",
  command: "pod-yard self auth login --profile live",
  argv: ["pod-yard", "self", "auth", "login", "--profile", "live"],
};

afterEach(() => {
  vi.useRealTimers();
});

describe("self auth finish", () => {
  test("waits for the approval, then stores the Sign-in for later commands", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    const finishing = client.run(FINISH);
    await until(() => provider.polls() >= 2);
    provider.approve();
    const finished = await finishing;
    const list = await client.run(["list"]);

    expect(finished).toMatchObject({ exitCode: 0, stderr: "" });
    expect(finished.envelope).toEqual({
      ok: true,
      data: { profile: "live", server: provider.url, account: ANA },
      meta: { runId: expect.any(String) as unknown, durationMs: 0, warnings: [], profile: "live" },
    });
    expect(list.envelope).toMatchObject({ ok: true, data: { status: 200 } });
  });

  test("succeeds again after it has succeeded, without asking the server", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN);
    provider.approve();
    await client.run(FINISH);

    const again = await client.run(FINISH, { now: NOW + 2 * LIFETIME_MS });

    expect(again.envelope).toMatchObject({
      ok: true,
      data: { profile: "live", account: ANA },
      meta: { warnings: [] },
    });
    expect(provider.polls()).toBe(1);
  });

  test("ends with its Timeout, and the same call succeeds after the approval", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    const late = await client.run(SHORTLY);
    provider.approve();
    const finished = await client.run(SHORTLY);

    expect(late.envelope).toMatchObject({
      error: {
        code: "DEADLINE_EXCEEDED",
        outcome: "not_applied",
        message: expect.stringContaining("still waits") as unknown,
        recovery: { strategy: "retry" },
      },
      meta: { profile: "live" },
    });
    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ANA } });
  });

  test("keeps the sign-in waiting after an Interrupt", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN);
    const interrupt = Promise.withResolvers<(signal: Interrupt) => void>();

    const finishing = client.run(FINISH, { interrupts: interrupt.resolve });
    await until(() => provider.polls() > 0);
    (await interrupt.promise)("SIGINT");
    const stopped = await finishing;
    provider.approve();
    const finished = await client.run(FINISH);

    expect(stopped.envelope).toMatchObject({
      error: { code: "CANCELLED", outcome: "not_applied" },
    });
    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ANA } });
  });

  test("saves tokens that arrive after its answer, since the server gives them once", async () => {
    const provider = await startProvider({
      token: (poll) => (poll === 1 ? granted({}, 1500) : oauthError("invalid_grant")),
    });
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    const late = await client.run(SHORTLY);
    const list = await client.run(["list"]);
    const finished = await client.run(FINISH);

    expect(late.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", recovery: { strategy: "retry" } },
    });
    expect(list.envelope).toMatchObject({ ok: true });
    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ANA } });
    expect(provider.polls()).toBe(1);
  });

  test("succeeds twice at once, with one approval", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    const both = Promise.all([client.run(FINISH), client.run(FINISH)]);
    await until(() => provider.polls() >= 3);
    provider.approve();

    for (const { envelope } of await both) {
      expect(envelope).toMatchObject({ ok: true, data: { profile: "live", account: ANA } });
    }
  });

  test("finds the Sign-in that another call stores while the server no longer knows the code", async () => {
    const provider = await startProvider({
      token: (poll) => (poll === 1 ? granted({}, 700) : oauthError("invalid_grant")),
    });
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    const first = client.run(FINISH);
    await until(() => provider.polls() === 1);
    const second = await client.run(FINISH, { now: NOW + 30_000 });

    expect(second.envelope).toMatchObject({ ok: true, data: { account: ANA } });
    expect((await first).envelope).toMatchObject({ ok: true });
    expect(provider.polls()).toBe(2);
  });
});

describe("a sign-in that nobody can approve any more", () => {
  test.each([
    { error: "access_denied", message: "The user denied the sign-in" },
    { error: "expired_token", message: "The time to approve the sign-in is over" },
    { error: "invalid_grant", message: "The server does not know the sign-in any more" },
  ])("$error is AUTH_REQUIRED, then and later, and login starts anew", async (ending) => {
    const provider = await startProvider({ token: () => oauthError(ending.error) });
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    const finished = await client.run(FINISH);
    const again = await client.run(FINISH);
    const started = await client.run(LOGIN);

    for (const { envelope } of [finished, again]) {
      expect(envelope).toMatchObject({
        error: {
          code: "AUTH_REQUIRED",
          outcome: "not_applied",
          message: expect.stringContaining(ending.message) as unknown,
          recovery: SIGN_IN_AGAIN,
        },
      });
    }
    expect(provider.polls()).toBe(1);
    expect(started.envelope).toMatchObject({ data: { code: `${USER_CODE}-2` } });
  });

  test("is one whose time is over, without asking the server", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN, { now: NOW });

    const { envelope } = await client.run(FINISH, { now: NOW + LIFETIME_MS + 1000 });

    expect(envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", recovery: SIGN_IN_AGAIN },
    });
    expect(provider.polls()).toBe(0);
  });

  test("is one that was never started, with a Profile and without", async () => {
    const provider = await startProvider();

    const named = await (await deviceClient(provider)).run(FINISH);
    const nameless = await clientOf(deviceCli()).run(FINISH);

    expect(named.envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", recovery: SIGN_IN_AGAIN },
    });
    expect(nameless.envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        recovery: { strategy: "manual", command: "pod-yard self auth login" },
      },
    });
  });
});

async function pollsAfter(
  token: (poll: number) => Answer | undefined,
  startsMs: readonly number[],
): Promise<readonly number[]> {
  const provider = await startProvider({ device: { interval: undefined }, token });
  const client = await deviceClient(provider);
  await client.run(LOGIN, { now: NOW });
  const polls: number[] = [];
  for (const start of startsMs) {
    await client.run(SHORTLY, { now: NOW + start });
    polls.push(provider.polls());
  }
  return polls;
}

const pending = (): Answer => oauthError("authorization_pending");

const slowTwice = (poll: number): Answer => (poll <= 2 ? oauthError("slow_down") : pending());

describe("how often finish asks", () => {
  const LATER = 60_000;

  test("is every 5 seconds when the server names no interval, over all calls", async () => {
    expect(await pollsAfter(pending, [0, 4000, 5000, 9000, 10_500])).toEqual([0, 0, 1, 1, 2]);
  });

  test("is 5 seconds less often after each slow_down, and stays so", async () => {
    const starts = [5000, 14_000, 15_500, 29_500, 31_000, 45_000, 47_000];
    expect(await pollsAfter(slowTwice, starts)).toEqual([1, 1, 2, 2, 3, 3, 4]);
  });

  test("is half as often after a request that timed out", async () => {
    const provider = await startProvider({
      device: { interval: undefined },
      token: (poll) => (poll === 1 ? "hang" : undefined),
    });
    const client = await deviceClient(provider);
    await client.run(LOGIN, { now: NOW });

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const finishing = client.run(FINISH, { now: NOW + LATER });
    await vi.waitFor(() => {
      expect(provider.polls()).toBe(1);
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const late = await finishing;
    vi.useRealTimers();
    const polls: number[] = [];
    for (const start of [9000, 11_500]) {
      await client.run(SHORTLY, { now: NOW + LATER + 10_000 + start });
      polls.push(provider.polls());
    }

    expect(late.envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        details: { cause: "timeout" },
        recovery: { strategy: "retry" },
      },
    });
    expect(polls).toEqual([1, 2]);
  });
});

describe("a server that fails while finish asks", () => {
  test.each<{ readonly answer: Answer; readonly cause: string }>([
    { answer: "drop", cause: "network" },
    { answer: { status: 503, body: "Down" }, cause: "upstream" },
    { answer: granted({ token_type: "mac" }), cause: "upstream" },
    { answer: { status: 200, body: "<html>" }, cause: "upstream" },
  ])("is UNAVAILABLE by $cause, and the sign-in still waits", async ({ answer, cause }) => {
    const provider = await startProvider({
      token: (poll) => (poll === 1 ? answer : undefined),
    });
    const client = await deviceClient(provider);
    await client.run(LOGIN);
    provider.approve();

    const failed = await client.run(FINISH);
    const finished = await client.run(FINISH);

    expect(failed.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", details: { cause }, recovery: { strategy: "retry" } },
    });
    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ANA } });
  });

  test("is UNAVAILABLE when it cannot be reached", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN);
    await provider.stop();

    const { envelope } = await client.run(FINISH);

    expect(envelope).toMatchObject({
      error: { code: "UNAVAILABLE", outcome: "not_applied", recovery: { strategy: "retry" } },
    });
  });

  test("needs a person when it rejects the client, in no words of its own", async () => {
    const provider = await startProvider({ token: () => oauthError("unauthorized_client") });
    const client = recorded(await deviceClient(provider));
    await client.run(LOGIN);

    const { envelope } = await client.run(FINISH);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("'unauthorized_client'") as unknown,
      },
    });
    expect(secretsIn(client.output())).toEqual([]);
  });

  test("reads an error that comes with the status 200", async () => {
    const provider = await startProvider({
      token: (poll) => (poll === 1 ? oauthError("authorization_pending", 200) : undefined),
    });
    const client = await deviceClient(provider);
    await client.run(LOGIN);
    provider.approve();

    expect((await client.run(FINISH)).envelope).toMatchObject({ ok: true });
  });
});

test("finish asks for no token that it could not store", async () => {
  const provider = await startProvider();
  const config = await tempDir();
  const client = await deviceClient(provider, deviceCli(), {
    env: { POD_YARD_CONFIG_DIR: config },
  });
  await client.run(LOGIN);
  provider.approve();
  await writeFile(join(config, "sign-ins"), "a file where the directory should be");

  const blocked = await client.run(FINISH);
  await rm(join(config, "sign-ins"));
  const finished = await client.run(FINISH);

  expect(blocked.envelope).toMatchObject({
    error: {
      code: "USER_ACTION_REQUIRED",
      message: expect.stringContaining("sign-ins") as unknown,
    },
  });
  expect(finished.envelope).toMatchObject({ ok: true, data: { account: ANA } });
});

describe("signing out", () => {
  const REVOKED = {
    path: "/revoke",
    form: { client_id: "pod-yard", token: "refresh-W8ub", token_type_hint: "refresh_token" },
    authorization: null,
  };

  test.each([{ argv: LOGOUT }, { argv: ["self", "profile", "delete", "live", "--yes"] }])(
    "$argv ends the Sign-in at the server and here",
    async ({ argv }) => {
      const provider = await startProvider();
      const config = await tempDir();
      const env = { POD_YARD_CONFIG_DIR: config };
      const client = await deviceClient(provider, deviceCli(), { env });
      await client.run(LOGIN);
      provider.approve();
      await client.run(FINISH);

      const signedOut = await client.run(argv);

      expect(signedOut.envelope).toMatchObject({ ok: true, meta: { warnings: [] } });
      expect(provider.received.at(-1)).toEqual(REVOKED);
      const left = await filesIn(config);
      expect(left.filter((path) => !path.includes("profiles"))).toEqual([]);
    },
  );

  test.each([{ argv: LOGOUT }, { argv: ["self", "profile", "delete", "live", "--yes"] }])(
    "$argv removes the Sign-in here also when the server does not answer, and warns",
    async ({ argv }) => {
      const provider = await startProvider({ revocation: { status: 503, body: {} } });
      const client = await deviceClient(provider);
      await client.run(LOGIN);
      provider.approve();
      await client.run(FINISH);

      const signedOut = await client.run(argv);
      await client.run(["self", "profile", "set", "live", "--url", provider.url]);
      const list = await client.run(["list"]);

      expect(signedOut.envelope).toMatchObject({
        ok: true,
        meta: { warnings: [{ code: "REVOKE_FAILED" }] },
      });
      expect(list.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    },
  );

  test("revokes the access token when there is no refresh token, and asks nothing without an endpoint", async () => {
    const provider = await startProvider({
      token: () => granted({ refresh_token: undefined }),
    });
    const client = await deviceClient(provider);
    const cli = deviceCli((url) => ({
      ...clientAt(url),
      endpoints: { token: `${url}/token`, deviceAuthorization: `${url}/device_authorization` },
    }));
    const without = await deviceClient(provider, cli);
    for (const each of [without, client]) {
      await each.run(LOGIN);
      await each.run(FINISH);
      expect((await each.run(LOGOUT)).envelope).toMatchObject({
        data: { removed: true },
        meta: { warnings: [] },
      });
    }

    expect(provider.received.filter(({ path }) => path === "/revoke")).toEqual([
      {
        ...REVOKED,
        form: { client_id: "pod-yard", token: "access-Zq1s", token_type_hint: "access_token" },
      },
    ]);
  });

  test("ends a sign-in that waits", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    await client.run(LOGOUT);
    const finished = await client.run(FINISH);

    expect(finished.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });
});

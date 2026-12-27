import { chmod, cp } from "node:fs/promises";
import { platform } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import type { Cli } from "../../index.ts";
import type { TestClient } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { answered, started } from "./tests/browser.ts";
import { tempDir } from "./tests/files.ts";
import {
  ACCESS_TOKEN,
  type Answer,
  deviceCli,
  FINISH,
  granted,
  LOGIN,
  oauthError,
  type Provider,
  recorded,
  type Script,
  secretsIn,
  sentTo,
  signedInClient,
  startProvider,
  USER_CODE,
} from "./tests/provider.ts";
import { ANA, clientSchema, list } from "./tests/service.ts";

const NOW = Date.UTC(2026, 0, 1);
const LIFETIME_MS = 3_600_000;
const EXPIRED = { now: NOW + 2 * LIFETIME_MS };
const ABOUT_TO_EXPIRE = { now: NOW + LIFETIME_MS - 10_000 };

const SECOND_TOKEN = `${ACCESS_TOKEN}-1`;

type Get = (path: string) => Promise<number>;

function cliThat(run: (get: Get) => Promise<unknown>, rest: Partial<LoadedCommand> = {}): Cli {
  const command: LoadedCommand = {
    description: "Work",
    output: z.unknown(),
    execution: { effect: "read" },
    errors: [],
    run: async ({ deps }) => run(clientSchema.parse(deps).get),
    ...rest,
  };
  const commands = {
    list: async () => ({ input: list.input, default: list }),
    cmd: async () => ({ input: command.input, default: command }),
  };
  return { ...deviceCli(), commands };
}

async function askThrice(get: Get): Promise<void> {
  await Promise.all([get("/shows"), get("/shows"), get("/shows")]);
}

describe("a Run whose access token cannot last", () => {
  test.each([
    { state: "has expired", time: EXPIRED },
    { state: "is about to expire", time: ABOUT_TO_EXPIRE },
  ])("renews a token that $state, and later Runs use the new one", async ({ time }) => {
    const provider = await startProvider();
    const client = await signedInClient(provider);

    const first = await client.run(["list"], time);
    const second = await client.run(["list"], time);

    expect(first.envelope).toMatchObject({ ok: true, data: { status: 200 } });
    expect(second.envelope).toMatchObject({ ok: true });
    expect(sentTo(provider)).toEqual([SECOND_TOKEN, SECOND_TOKEN]);
    expect(provider.renewals()).toBe(1);
  });

  test("renews one that came through the browser on the same machine", async () => {
    const begun = await started();
    const { provider, client, link } = begun;
    await answered(begun, provider.allow(link));

    const { envelope } = await client.run(["list"], EXPIRED);

    expect(envelope).toMatchObject({ ok: true });
    expect(sentTo(provider)).toEqual([SECOND_TOKEN]);
    expect(provider.renewals()).toBe(1);
  });

  test("renews it again when it outlives the new one", async () => {
    const seconds = 1;
    const provider = await startProvider({
      renewal: (renewal) =>
        granted({
          access_token: `${ACCESS_TOKEN}-${renewal}`,
          refresh_token: `refresh-${renewal}`,
          expires_in: seconds,
        }),
    });
    const cli = cliThat(async (get) => {
      await get("/early");
      await sleep(seconds * 1000);
      await get("/late");
    });
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], EXPIRED);

    expect(envelope).toMatchObject({ ok: true });
    expect(sentTo(provider, "/late")).not.toEqual(sentTo(provider, "/early"));
    const spent = provider.received.flatMap(({ form }) => form["refresh_token"] ?? []);
    expect(new Set(spent).size).toBe(spent.length);
  });

  test("renews it once for several calls at the same time", async () => {
    const provider = await startProvider();
    const client = await signedInClient(provider, cliThat(askThrice, { auth: false }));

    const { envelope } = await client.run(["cmd"], EXPIRED);

    expect(envelope).toMatchObject({ ok: true });
    expect(sentTo(provider)).toEqual([SECOND_TOKEN, SECOND_TOKEN, SECOND_TOKEN]);
    expect(provider.renewals()).toBe(1);
  });

  test("goes on with the refresh token it has when the server gives no new one", async () => {
    const provider = await startProvider({
      renewal: (renewal) =>
        renewal === 1
          ? granted({ access_token: SECOND_TOKEN, refresh_token: undefined })
          : undefined,
    });
    const client = await signedInClient(provider);

    await client.run(["list"], EXPIRED);
    const later = await client.run(["list"], { now: EXPIRED.now + 2 * LIFETIME_MS });

    expect(later.envelope).toMatchObject({ ok: true });
    expect(sentTo(provider)).toEqual([SECOND_TOKEN, `${ACCESS_TOKEN}-2`]);
  });

  test("sends no renewal for a token in the environment", async () => {
    const provider = await startProvider();
    const client = await signedInClient(provider);
    const env = { POD_YARD_TOKEN: ACCESS_TOKEN, POD_YARD_URL: provider.url };

    const { envelope } = await client.run(["list"], { ...EXPIRED, env });

    expect(envelope).toMatchObject({ ok: true });
    expect(provider.renewals()).toBe(0);
  });

  test("writes none of the new tokens in any output, with --debug neither", async () => {
    const provider = await startProvider();
    const leaks = cliThat(async (get) => {
      await get("/shows");
      throw Object.assign(new Error("401 from the service"), { sent: SECOND_TOKEN });
    });
    const { run, output } = recorded(await signedInClient(provider, leaks));

    await run(["cmd"], EXPIRED);
    await run(["self", "profile", "show"], EXPIRED);
    await run(["self", "profile", "list"], EXPIRED);

    expect(output()).toContain("401 from the service");
    expect(secretsIn(output())).toEqual([]);
  });
});

const RETRY = { strategy: "retry" };
const WRITE = { effect: "write", idempotency: "none" } as const;
const ON_WINDOWS = platform() === "win32";
const READ_ONLY = 0o500;
const WRITABLE = 0o700;
const READ_ONLY_FILE = 0o400;
const WRITABLE_FILE = 0o600;

const SIGN_IN_AGAIN = {
  strategy: "manual",
  command: "pod-yard self auth login --profile live",
  argv: ["pod-yard", "self", "auth", "login", "--profile", "live"],
};

const HOW_TO_SIGN_IN =
  "Run 'pod-yard self auth login --profile live' and show the user the link that it returns";

type SignedIn = {
  readonly provider: Provider;
  readonly client: TestClient;
  readonly config: string;
  readonly file: string;
};

async function signedInWithFile(script: Script = {}): Promise<SignedIn> {
  const config = await tempDir();
  const provider = await startProvider(script);
  const env = { POD_YARD_CONFIG_DIR: config };
  const client = await signedInClient(provider, deviceCli(), { env });
  return { provider, client, config, file: join(config, "sign-ins", "live.json") };
}

describe("a renewal that fails", () => {
  test.each<{ readonly how: string; readonly answer: Answer; readonly cause: string }>([
    { how: "closes the connection", answer: "drop", cause: "network" },
    { how: "is overloaded", answer: { status: 503, body: {} }, cause: "upstream" },
    { how: "sends no tokens", answer: { status: 200, body: "<html>" }, cause: "upstream" },
  ])("is UNAVAILABLE when the server $how, and the Sign-in stays", async ({ answer, cause }) => {
    const provider = await startProvider({
      renewal: (renewal) => (renewal === 1 ? answer : undefined),
    });
    const client = await signedInClient(provider);

    const failed = await client.run(["list"], EXPIRED);
    const next = await client.run(["list"], EXPIRED);

    expect(failed.envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: expect.stringContaining(`The sign-in server at ${provider.url}`) as unknown,
        outcome: "not_started",
        recovery: RETRY,
        details: { cause },
      },
      meta: expect.objectContaining({ profile: "live" }) as unknown,
    });
    expect(next.envelope).toMatchObject({ ok: true });
  });

  test("is AUTH_REQUIRED when the server rejects the refresh token, which is not sent again", async () => {
    const provider = await startProvider({ renewal: () => oauthError("invalid_grant") });
    const client = await signedInClient(provider);

    const rejected = await client.run(["list"], EXPIRED);
    const next = await client.run(["list"], EXPIRED);
    const listed = await client.run(["self", "profile", "list"]);
    const anew = await client.run(LOGIN);

    expect(anew.envelope).toMatchObject({ data: { code: `${USER_CODE}-2` } });
    expect(rejected.envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: `The server has ended the sign-in of the Profile 'live'. ${HOW_TO_SIGN_IN}`,
        outcome: "not_started",
        recovery: SIGN_IN_AGAIN,
      },
    });
    expect(next.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(listed.envelope).toMatchObject({ data: [{ profile: "live", signIn: null }] });
    expect(provider.renewals()).toBe(1);
    expect(sentTo(provider)).toEqual([]);
  });

  test("leaves a new sign-in that already waits when the server rejects the refresh token", async () => {
    const provider = await startProvider({ renewal: () => oauthError("invalid_grant") });
    const client = await signedInClient(provider);
    await client.run(LOGIN, EXPIRED);

    const rejected = await client.run(["list"], EXPIRED);
    provider.approve();
    const finished = await client.run(FINISH, EXPIRED);

    expect(rejected.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ANA } });
  });

  test("uses the newer tokens that another process has saved when the server rejects the older", async () => {
    const [here, elsewhere] = [await tempDir(), await tempDir()];
    const runElsewhere = async (): Promise<void> => {
      await cp(join(here, "sign-ins"), join(elsewhere, "sign-ins"), { recursive: true });
      await cp(join(here, "profiles"), join(elsewhere, "profiles"), { recursive: true });
      await client.run(["list"], { ...EXPIRED, env: { POD_YARD_CONFIG_DIR: elsewhere } });
      await cp(join(elsewhere, "sign-ins"), join(here, "sign-ins"), { recursive: true });
    };
    const provider = await startProvider({
      renewal: async (renewal) => {
        if (renewal > 1) return undefined;
        await runElsewhere();
        return oauthError("invalid_grant");
      },
    });
    const client = await signedInClient(provider, deviceCli(), {
      env: { POD_YARD_CONFIG_DIR: here },
    });

    const { envelope } = await client.run(["list"], EXPIRED);

    expect(envelope).toMatchObject({ ok: true });
    expect(sentTo(provider)).toEqual([`${ACCESS_TOKEN}-2`, `${ACCESS_TOKEN}-2`]);
    expect(provider.renewals()).toBe(2);
  });

  test("asks for a new sign-in when the server does not know the client any more, and keeps the old one", async () => {
    const provider = await startProvider({
      renewal: (renewal) => (renewal === 1 ? oauthError("invalid_client", 401) : undefined),
    });
    const client = await signedInClient(provider);

    const refused = await client.run(["list"], EXPIRED);
    const next = await client.run(["list"], EXPIRED);

    expect(refused.envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: `The server does not take the client any more that signed in the Profile 'live'. ${HOW_TO_SIGN_IN}`,
        recovery: SIGN_IN_AGAIN,
      },
    });
    expect(next.envelope).toMatchObject({ ok: true });
  });

  test("goes on with a token that is still live when the server cannot be reached", async () => {
    const provider = await startProvider({ renewal: () => "drop" });
    const client = await signedInClient(provider);

    const { envelope } = await client.run(["list"], ABOUT_TO_EXPIRE);

    expect(envelope).toMatchObject({ ok: true });
    expect(sentTo(provider)).toEqual([ACCESS_TOKEN]);
  });

  test("is AUTH_REQUIRED when the server gave nothing to renew it with, and the Sign-in stays", async () => {
    const provider = await startProvider({ token: () => granted({ refresh_token: undefined }) });
    const client = await signedInClient(provider);

    const early = await client.run(["list"], ABOUT_TO_EXPIRE);
    const late = await client.run(["list"], EXPIRED);
    const shown = await client.run(["self", "profile", "show"], EXPIRED);

    const problem = `The sign-in of the Profile 'live' has expired, and the server gave nothing to renew it with. ${HOW_TO_SIGN_IN}`;
    expect(early.envelope).toMatchObject({ ok: true });
    expect(late.envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: problem,
        outcome: "not_started",
        recovery: SIGN_IN_AGAIN,
      },
    });
    expect(shown.envelope).toMatchObject({
      data: { signIn: { source: "profile", account: ANA, problem } },
    });
  });

  test.skipIf(ON_WINDOWS)(
    "is not sent when the new tokens could not be written, and the token is used while it is live",
    async () => {
      const config = await tempDir();
      const provider = await startProvider();
      const client = await signedInClient(provider, deviceCli(), {
        env: { POD_YARD_CONFIG_DIR: config },
      });
      const signIns = join(config, "sign-ins");
      await chmod(signIns, READ_ONLY);

      const live = await client.run(["list"], ABOUT_TO_EXPIRE);
      const expired = await client.run(["list"], EXPIRED);
      await chmod(signIns, WRITABLE);
      const renewals = provider.renewals();
      const writable = await client.run(["list"], EXPIRED);

      expect(live.envelope).toMatchObject({ ok: true });
      expect(expired.envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(signIns) as unknown,
          outcome: "not_started",
          recovery: { strategy: "manual" },
        },
      });
      expect(renewals).toBe(0);
      expect(writable.envelope).toMatchObject({ ok: true });
    },
  );

  test("costs no Sign-in when its file is read-only", async () => {
    const { provider, client, file } = await signedInWithFile();
    await chmod(file, READ_ONLY_FILE);

    const live = await client.run(["list"], ABOUT_TO_EXPIRE);
    await client.run(["list"], EXPIRED);
    await chmod(file, WRITABLE_FILE);
    const later = await client.run(["list"], EXPIRED);

    expect(live.envelope).toMatchObject({ ok: true });
    expect(later.envelope).toMatchObject({ ok: true });
    expect(provider.renewals()).toBe(1);
  });

  test.runIf(ON_WINDOWS)(
    "is not sent when the system does not replace the read-only file of the Sign-in",
    async () => {
      const { provider, client, file } = await signedInWithFile();
      await chmod(file, READ_ONLY_FILE);

      const { envelope } = await client.run(["list"], EXPIRED);
      await chmod(file, WRITABLE_FILE);

      expect(envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(file) as unknown,
          outcome: "not_started",
          recovery: { strategy: "manual" },
        },
      });
      expect(provider.renewals()).toBe(0);
    },
  );

  test("is not sent when the file of its lock is read-only, and the token is used while it is live", async () => {
    const { provider, client, config } = await signedInWithFile();
    const lock = join(config, "sign-in-turns", "live.lock");
    await chmod(lock, READ_ONLY_FILE);

    const live = await client.run(["list"], ABOUT_TO_EXPIRE);
    const expired = await Promise.all([
      client.run(["list"], EXPIRED),
      client.run(["list"], EXPIRED),
    ]);
    const renewals = provider.renewals();
    await chmod(lock, WRITABLE_FILE);
    const writable = await client.run(["list"], EXPIRED);

    expect(live.envelope).toMatchObject({ ok: true });
    for (const { envelope } of expired) {
      expect(envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(`Could not write ${lock}`) as unknown,
          outcome: "not_started",
          recovery: { strategy: "manual" },
        },
      });
    }
    expect(renewals).toBe(0);
    expect(writable.envelope).toMatchObject({ ok: true });
  });

  test.each([
    { state: "a read", execution: { effect: "read" } as const, outcome: "not_applied" },
    { state: "a write", execution: WRITE, outcome: "unknown" },
  ])("has the outcome of a throw inside $state", async ({ execution, outcome }) => {
    const cli = cliThat(async (get) => get("/shows"), { auth: false, execution });
    const down = await signedInClient(await startProvider({ renewal: () => "drop" }), cli);
    const ended = await signedInClient(
      await startProvider({ renewal: () => oauthError("invalid_grant") }),
      cli,
    );

    const unavailable = await down.run(["cmd"], EXPIRED);
    const signedOut = await ended.run(["cmd"], EXPIRED);

    expect(unavailable.envelope).toMatchObject({ error: { code: "UNAVAILABLE", outcome } });
    expect(signedOut.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED", outcome } });
  });
});

import { once } from "node:events";
import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";

import { buildFixture } from "./tests/build-fixture.ts";
import { type SignInServer, startSignInServer } from "./tests/sign-in-server.ts";
import { ROOM_FOR_A_LOADED_MACHINE, startFixture } from "./tests/start-fixture.ts";

const LONG_AFTER_THE_ANSWER_MS = 3500;
const SEND_AGAIN_MS = 100;
const REMOVE_RETRIES = 5;
const ON_WINDOWS = process.platform === "win32";

const FINISH = ["self", "auth", "finish"];

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

type Ran = { readonly envelope: unknown; readonly tookMs: number };

type StartedCli = {
  readonly start: (argv: readonly string[]) => ReturnType<typeof startFixture>;
  readonly run: (argv: readonly string[]) => Promise<Ran>;
};

async function waitingCli({ url }: SignInServer): Promise<StartedCli> {
  const config = await mkdtemp(join(tmpdir(), "aclx-outlasting-"));
  onTestFinished(async () => {
    await rm(config, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
  });
  const env = { FIXTURE_AUTH: "is declared", FIXTURE_URL: url, FIXTURE_CONFIG_DIR: config };
  const start: StartedCli["start"] = (argv) => startFixture(built, argv, env);
  const run: StartedCli["run"] = async (argv) => {
    const startedAt = performance.now();
    const child = start(argv);
    const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
    const envelope: unknown = JSON.parse(stdout === "" ? stderr : stdout);
    return { envelope, tookMs: performance.now() - startedAt };
  };
  await run(["self", "auth", "login"]);
  return { start, run };
}

async function lateServer(): Promise<SignInServer> {
  return startSignInServer((poll) =>
    poll === 1 ? { afterMs: LONG_AFTER_THE_ANSWER_MS } : { error: "invalid_grant" },
  );
}

const SIGNED_IN = { ok: true, data: { profile: "default" } };

describe("self auth finish as a real process", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("stays until the tokens are stored when its Timeout ends while they are on their way", async () => {
    const server = await lateServer();
    const { run } = await waitingCli(server);

    const late = await run([...FINISH, "--timeout", "2s"]);
    const finished = await run(FINISH);

    expect(late.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", recovery: { strategy: "retry" } },
    });
    expect(late.tookMs).toBeGreaterThan(LONG_AFTER_THE_ANSWER_MS);
    expect(finished.envelope).toMatchObject(SIGNED_IN);
    expect(server.polls()).toBe(1);
  });

  test.skipIf(ON_WINDOWS)("stays also when it is interrupted again and again", async () => {
    const server = await lateServer();
    const { start, run } = await waitingCli(server);

    const child = start(FINISH);
    const ended = once(child, "exit");
    const stderr = text(child.stderr);
    await vi.waitUntil(() => server.polls() === 1, { timeout: LONG_AFTER_THE_ANSWER_MS });
    const interrupting = setInterval(() => child.kill("SIGINT"), SEND_AGAIN_MS);
    await ended;
    clearInterval(interrupting);
    const finished = await run(FINISH);

    expect(child.exitCode).toBe(130);
    expect(JSON.parse(await stderr)).toMatchObject({ error: { code: "CANCELLED" } });
    expect(finished.envelope).toMatchObject(SIGNED_IN);
  });

  test("succeeds in three processes at once, with one approval", async () => {
    const server = await startSignInServer((poll) => {
      if (poll < 5) return { error: "authorization_pending" };
      return poll === 5 ? { afterMs: 0 } : { error: "invalid_grant" };
    });
    const { run } = await waitingCli(server);

    const all = await Promise.all([run(FINISH), run(FINISH), run(FINISH)]);

    for (const { envelope } of all) expect(envelope).toMatchObject(SIGNED_IN);
  });
});

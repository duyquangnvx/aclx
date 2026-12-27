import { once } from "node:events";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";

import { buildFixture } from "./tests/build-fixture.ts";
import { FINISH, waitingCli } from "./tests/sign-in-cli.ts";
import { type SignInServer, startSignInServer } from "./tests/sign-in-server.ts";
import { ROOM_FOR_A_LOADED_MACHINE } from "./tests/start-fixture.ts";

const LONG_AFTER_THE_ANSWER_MS = 5000;
const SEND_AGAIN_MS = 100;
const INTERRUPTS_UNTIL_AFTER_THE_GRACE_PERIOD = 10;
const ON_WINDOWS = process.platform === "win32";

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

async function lateServer(): Promise<SignInServer> {
  return startSignInServer((poll) =>
    poll === 1 ? { afterMs: LONG_AFTER_THE_ANSWER_MS } : { error: "invalid_grant" },
  );
}

const SIGNED_IN = { ok: true, data: { profile: "default" } };

describe("self auth finish as a real process", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("stays until the tokens are stored when its Timeout ends while they are on their way", async () => {
    const server = await lateServer();
    const { run } = await waitingCli(built, server);

    const late = await run([...FINISH, "--timeout", "3s"]);
    const finished = await run(FINISH);

    expect(late.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", recovery: { strategy: "retry" } },
    });
    expect(late.tookMs).toBeGreaterThan(LONG_AFTER_THE_ANSWER_MS);
    expect(finished.envelope).toMatchObject(SIGNED_IN);
    expect(server.polls()).toBe(1);
  });

  test.skipIf(ON_WINDOWS)("stays also when it is interrupted again and again", async () => {
    const { promise: interrupted, resolve: letServerAnswer } = Promise.withResolvers<void>();
    const server = await startSignInServer(async (poll) => {
      if (poll > 1) return { error: "invalid_grant" };
      await interrupted;
      return { afterMs: 0 };
    });
    const { start, run } = await waitingCli(built, server);

    const child = start(FINISH);
    const ended = once(child, "exit");
    const stderr = text(child.stderr);
    await vi.waitUntil(() => server.polls() === 1, { timeout: LONG_AFTER_THE_ANSWER_MS });
    for (let sent = 0; sent < INTERRUPTS_UNTIL_AFTER_THE_GRACE_PERIOD; sent += 1) {
      child.kill("SIGINT");
      await sleep(SEND_AGAIN_MS);
    }
    letServerAnswer();
    await ended;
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
    const { run } = await waitingCli(built, server);

    const all = await Promise.all([run(FINISH), run(FINISH), run(FINISH)]);

    for (const { envelope } of all) expect(envelope).toMatchObject(SIGNED_IN);
  });
});

const LEAVES_THE_TOKEN = { FIXTURE_IDENTIFY: "leaves an error" };

describe("what --debug prints of an error that identify leaves", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("hides a token that finish got in an earlier call", async () => {
    const server = await startSignInServer(() => ({ afterMs: 0 }));
    const { start, run } = await waitingCli(built, server, onTestFinished, LEAVES_THE_TOKEN);
    await run(FINISH);

    const stderr = await text(start([...FINISH, "--debug"]).stderr);

    expect(server.polls()).toBe(1);
    expect(stderr).toContain("the service refused ***");
    expect(stderr).not.toContain("access-0");
  });

  test("hides a token that a person gave while finish waited", async () => {
    const server = await startSignInServer(() => ({ error: "authorization_pending" }));
    const { start, run } = await waitingCli(built, server, onTestFinished, LEAVES_THE_TOKEN);
    const file = join(built, "given-token.txt");
    writeFileSync(file, "given-Zq1s");

    const stderr = text(start([...FINISH, "--debug"]).stderr);
    await vi.waitUntil(() => server.polls() > 0, { timeout: LONG_AFTER_THE_ANSWER_MS });
    await run(["self", "auth", "login", "--token-file", file]);

    expect(await stderr).toContain("the service refused ***");
    expect(await stderr).not.toContain("given-Zq1s");
  });
});

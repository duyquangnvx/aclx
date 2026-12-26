import { once } from "node:events";
import { rmSync } from "node:fs";
import process from "node:process";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { buildFixture } from "./tests/build-fixture.ts";
import { FINISH, waitingCli } from "./tests/sign-in-cli.ts";
import { type SignInServer, startSignInServer } from "./tests/sign-in-server.ts";
import { ROOM_FOR_A_LOADED_MACHINE } from "./tests/start-fixture.ts";

const LONG_AFTER_THE_ANSWER_MS = 5000;
const SEND_AGAIN_MS = 100;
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
    const server = await lateServer();
    const { start, run } = await waitingCli(built, server);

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
    const { run } = await waitingCli(built, server);

    const all = await Promise.all([run(FINISH), run(FINISH), run(FINISH)]);

    for (const { envelope } of all) expect(envelope).toMatchObject(SIGNED_IN);
  });
});

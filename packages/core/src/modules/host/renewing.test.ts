import { once } from "node:events";
import { rmSync } from "node:fs";
import process from "node:process";
import type { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import { afterAll, beforeAll, describe, expect, test, type TestContext, vi } from "vitest";

import { buildFixture } from "./tests/build-fixture.ts";
import { FINISH, type StartedCli, waitingCli } from "./tests/sign-in-cli.ts";
import { type SignInServer, startSignInServer } from "./tests/sign-in-server.ts";
import { ROOM_FOR_A_LOADED_MACHINE } from "./tests/start-fixture.ts";

const ON_WINDOWS = process.platform === "win32";
const EXPIRED_AT_ONCE = { afterMs: 0, expiresInSeconds: 0.001 };
const TIME_TO_START_MS = 30_000;
const LONGEST_RENEWAL_MS = 10_000;
const ROOM_MS = 20_000;
const LONG_AFTER_THE_ERROR_MS = 1000;

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

type Renewing = StartedCli & {
  readonly server: SignInServer;
  readonly release: () => void;
  readonly underWay: () => Promise<void>;
};

async function signedInCli({ onTestFinished }: TestContext): Promise<Renewing> {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  const server = await startSignInServer(
    () => EXPIRED_AT_ONCE,
    async (renewal) => (renewal === 1 ? released : undefined),
    onTestFinished,
  );
  const { start, run } = await waitingCli(built, server, onTestFinished);
  await run(FINISH);
  const underWay = async (): Promise<void> => {
    await vi.waitUntil(() => server.renewals() === 1, { timeout: TIME_TO_START_MS });
  };
  return { server, start, run, release, underWay };
}

async function firstLineOf(stream: Readable): Promise<unknown> {
  let written = "";
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    written += String(chunk);
    if (written.includes("\n")) break;
  }
  return JSON.parse(written);
}

const SUCCESS = { ok: true, data: { message: "hello" } };

describe.concurrent("a renewal in a real process", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("is finished after the answer of a Run that its Deadline stopped", async (context) => {
    const { server, start, run, release, underWay } = await signedInCli(context);

    const child = start(["greet", "--timeout", "5s"]);
    const exited = once(child, "exit");
    const answered = firstLineOf(child.stderr);
    await underWay();
    const envelope = await answered;
    const endedBefore = child.exitCode !== null;
    release();
    await exited;
    const next = await run(["greet"]);

    expect(envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_started" },
    });
    expect(endedBefore).toBe(false);
    expect(next.envelope).toMatchObject(SUCCESS);
    expect(server.renewals()).toBe(1);
  });

  test.skipIf(ON_WINDOWS)(
    "is finished when an Interrupt comes, and more after it",
    async (context) => {
      const { server, start, run, release, underWay } = await signedInCli(context);

      const child = start(["greet"]);
      const exited = once(child, "exit");
      const answered = firstLineOf(child.stderr);
      await underWay();
      child.kill("SIGINT");
      const envelope = await answered;
      child.kill("SIGINT");
      child.kill("SIGTERM");
      release();
      await exited;
      const next = await run(["greet"]);

      expect(envelope).toMatchObject({ error: { code: "CANCELLED", outcome: "not_started" } });
      expect(child.exitCode).toBe(130);
      expect(next.envelope).toMatchObject(SUCCESS);
      expect(server.renewals()).toBe(1);
    },
  );

  test("keeps the process for 10 seconds at most when no reply comes", async (context) => {
    const { start } = await signedInCli(context);

    const child = start(["greet", "--timeout", "5s"]);
    const exited = once(child, "exit");
    await firstLineOf(child.stderr);
    const answeredAt = performance.now();
    await exited;

    expect(performance.now() - answeredAt).toBeLessThan(LONGEST_RENEWAL_MS + ROOM_MS);
    expect(child.signalCode).toBeNull();
  });

  test("does not hold up the next Run when its process is killed", async (context) => {
    const { server, start, run, underWay } = await signedInCli(context);

    const child = start(["greet"]);
    const exited = once(child, "exit");
    await underWay();
    child.kill("SIGKILL");
    await exited;
    const next = await run(["greet"]);

    expect(next.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(server.renewals()).toBe(2);
    expect(next.tookMs).toBeLessThan(LONGEST_RENEWAL_MS + ROOM_MS);
  });

  test("is waited for by another process", async (context) => {
    const { server, start, run, release, underWay } = await signedInCli(context);

    const first = start(["greet"]);
    const written = text(first.stdout);
    await underWay();
    const stopped = await run(["greet", "--timeout", "5s"]);
    const second = run(["greet"]);
    release();

    expect(stopped.envelope).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
    expect(JSON.parse(await written)).toMatchObject(SUCCESS);
    expect((await second).envelope).toMatchObject(SUCCESS);
    expect(server.renewals()).toBe(1);
  });

  test("is sent once for five processes that start at the same time", async (context) => {
    const { server, run, release } = await signedInCli(context);
    release();

    const all = await Promise.all(Array.from({ length: 5 }, async () => run(["greet"])));

    for (const { envelope } of all) expect(envelope).toMatchObject(SUCCESS);
    expect(server.renewals()).toBe(1);
  });

  test("is finished when nobody reads the answer", async (context) => {
    const { server, start, run, release, underWay } = await signedInCli(context);

    const child = start(["renews", "returns"]);
    child.stdout.destroy();
    const exited = once(child, "exit");
    await underWay();
    release();
    await exited;
    const next = await run(["greet"]);

    expect(child.exitCode).toBe(141);
    expect(next.envelope).toMatchObject(SUCCESS);
    expect(server.renewals()).toBe(1);
  });

  test.for([
    { after: "throws", exitCode: 5 },
    { after: "throws-late", exitCode: 0 },
  ])(
    "is finished when an Uncaught error ends the process: $after",
    async ({ after, exitCode }, context) => {
      const { server, start, run, release, underWay } = await signedInCli(context);

      const child = start(["renews", after]);
      const exited = once(child, "exit");
      const answered = firstLineOf(after === "throws" ? child.stderr : child.stdout);
      await underWay();
      await answered;
      await sleep(LONG_AFTER_THE_ERROR_MS);
      const endedBefore = child.exitCode !== null;
      release();
      await exited;
      const next = await run(["greet"]);

      expect(endedBefore).toBe(false);
      expect(child.exitCode).toBe(exitCode);
      expect(next.envelope).toMatchObject(SUCCESS);
      expect(server.renewals()).toBe(1);
    },
  );
});

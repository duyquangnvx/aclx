import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { rmSync } from "node:fs";
import process from "node:process";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildFixture, fixtureBinIn } from "./tests/build-fixture.ts";

const LONG_AFTER_THE_GRACE_PERIOD_MS = 60_000;
const ROOM_FOR_A_LOADED_MACHINE = { timeout: 2 * LONG_AFTER_THE_GRACE_PERIOD_MS };
const ON_WINDOWS = process.platform === "win32";

let built = "";

beforeAll(() => {
  if (!ON_WINDOWS) built = buildFixture();
});

afterAll(() => {
  if (!ON_WINDOWS) rmSync(built, { recursive: true, force: true });
});

type Ended = { readonly exitCode: number | null; readonly signal: NodeJS.Signals | null };

function started(...argv: string[]) {
  const child = spawn(process.execPath, [fixtureBinIn(built), ...argv], {
    stdio: "pipe",
    timeout: LONG_AFTER_THE_GRACE_PERIOD_MS,
    killSignal: "SIGKILL",
  });
  const ended = new Promise<Ended>((resolve) => {
    child.on("exit", (exitCode, signal) => {
      resolve({ exitCode, signal });
    });
  });
  return { child, ended };
}

const SEND_AGAIN_MS = 100;

async function sendUntilItEnds(
  child: ChildProcess,
  ended: Promise<Ended>,
  signal: "SIGINT" | "SIGTERM",
): Promise<Ended> {
  for (;;) {
    child.kill(signal);
    const end = await Promise.race([ended, sleep(SEND_AGAIN_MS)]);
    if (end !== undefined) return end;
  }
}

describe.skipIf(ON_WINDOWS)("an Interrupt on a real process", ROOM_FOR_A_LOADED_MACHINE, () => {
  const OUTPUT_LENGTH = 512 * 1024;
  const INTERRUPTS = [
    { sent: "SIGINT", status: 130 },
    { sent: "SIGTERM", status: 143 },
  ] as const;

  test.each(INTERRUPTS)("$sent ends a handler that follows signal", async ({ sent, status }) => {
    const { child, ended } = started("follows");
    const stderr = text(child.stderr);
    await once(child.stdout, "data");

    child.kill(sent);

    expect(await ended).toEqual({ exitCode: status, signal: null });
    expect(await stderr).toMatch(/^\{"ok":false,.*\}\n$/u);
    expect(JSON.parse(await stderr)).toMatchObject({
      ok: false,
      error: {
        code: "CANCELLED",
        outcome: "unknown",
        recovery: { strategy: "reconcile" },
        details: { signal: sent },
      },
    });
  });

  test.each(INTERRUPTS)(
    "$sent ends a process that was reading a stdin that stays open",
    async ({ sent, status }) => {
      const { child, ended } = started("counts", "-");
      const stderr = text(child.stderr);
      await once(child.stdout, "data");

      child.kill(sent);

      expect(await ended).toEqual({ exitCode: status, signal: null });
      expect(JSON.parse(await stderr)).toMatchObject({
        error: { code: "CANCELLED", outcome: "not_applied", details: { signal: sent } },
      });
    },
  );

  test("ends the read of a stdin that a handler waits for without signal", async () => {
    const { child, ended } = started("gathers", "-");
    const stderr = text(child.stderr);
    await once(child.stdout, "data");

    child.kill("SIGTERM");

    expect(await ended).toEqual({ exitCode: 143, signal: null });
    expect(JSON.parse(await stderr)).toMatchObject({
      error: { code: "CANCELLED", outcome: "not_applied" },
      meta: { warnings: [{ code: "APP_WARNING", message: "The file was not read to its end" }] },
    });
  });

  test.each(INTERRUPTS)(
    "$sent ends a handler that never does, after the whole Envelope",
    async ({ sent, status }) => {
      const { child, ended } = started("ignores");
      const stderr = text(child.stderr);
      await once(child.stdout.resume(), "data");

      child.kill(sent);

      expect(await ended).toEqual({ exitCode: status, signal: null });
      expect(JSON.parse(await stderr)).toMatchObject({
        ok: false,
        error: { code: "CANCELLED", outcome: "unknown", details: { signal: sent } },
        meta: { warnings: [{ code: "APP_WARNING", message: "w".repeat(OUTPUT_LENGTH) }] },
      });
    },
  );

  test("a second one does not cut off an Envelope that is still being read", async () => {
    const { child, ended } = started("ignores");
    await once(child.stdout.resume(), "data");
    child.kill("SIGTERM");
    await once(child.stderr, "readable");

    child.kill("SIGINT");

    const stderr = await text(child.stderr);
    expect(await ended).toEqual({ exitCode: 143, signal: null });
    expect(JSON.parse(stderr)).toMatchObject({
      error: { code: "CANCELLED", details: { signal: "SIGTERM" } },
    });
  });

  test("ends a process whose output nobody reads, when it is repeated", async () => {
    const { child, ended } = started("ignores");
    await once(child.stdout, "readable");

    expect(await sendUntilItEnds(child, ended, "SIGTERM")).toEqual({
      exitCode: null,
      signal: "SIGTERM",
    });
  });

  test("ends what a handler left behind, once the Envelope is out", async () => {
    const { child, ended } = started("leaves");
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const envelope = await lines.next();

    expect(envelope.value).toMatch(/^\{"ok":true,.*\}$/u);
    expect(await sendUntilItEnds(child, ended, "SIGINT")).toEqual({
      exitCode: null,
      signal: "SIGINT",
    });
  });

  test.each(["SIGHUP", "SIGQUIT"] as const)("%s keeps its default behaviour", async (signal) => {
    const { child, ended } = started("follows");
    await once(child.stdout, "data");

    child.kill(signal);

    expect(await ended).toEqual({ exitCode: null, signal });
  });
});

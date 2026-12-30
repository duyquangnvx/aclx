import { once } from "node:events";
import { rmSync } from "node:fs";
import process from "node:process";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildFixture } from "./tests/build-fixture.ts";
import { ROOM_FOR_A_LOADED_MACHINE, startFixture } from "./tests/start-fixture.ts";

const ON_WINDOWS = process.platform === "win32";
const ONE_ENVELOPE = /^\{"ok":false,.*\}\n$/u;

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

function started(argv: readonly string[], env: Readonly<Record<string, string>> = {}) {
  const child = startFixture(built, argv, env);
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const ended = once(child, "close").then(() => {
    const { exitCode, signalCode: signal } = child;
    return { stdout, stderr, exitCode, signal };
  });
  return { child, ended };
}

describe.concurrent("an Uncaught error stops the Run", ROOM_FOR_A_LOADED_MACHINE, () => {
  test.each([
    { how: "pair", when: "a promise rejects while the handler awaits another" },
    { how: "event", when: "an error event has no listener" },
    { how: "timer", when: "a timer callback throws" },
    { how: "chain", when: "what the handler awaits can never settle after it" },
    { how: "forgotten-write", when: "the handler succeeds after it" },
    { how: "failed-already", when: "the promise has failed before the handler succeeds" },
  ])("is INTERNAL when $when", async ({ how }) => {
    const { ended } = started(["mishandles", how]);

    const { stdout, stderr, exitCode, signal } = await ended;

    expect({ stdout, exitCode, signal }).toEqual({ stdout: "", exitCode: 5, signal: null });
    expect(stderr).toMatch(ONE_ENVELOPE);
    expect(JSON.parse(stderr)).toMatchObject({
      error: {
        code: "INTERNAL",
        message: "Unexpected error in mishandles",
        outcome: "unknown",
        recovery: { strategy: "reconcile" },
      },
    });
  });

  test("keeps the outcome and the message of a failure the handler still returns", async () => {
    const { ended } = started(["mishandles", "half-done"]);

    const { stderr, exitCode } = await ended;

    expect(exitCode).toBe(5);
    expect(JSON.parse(stderr)).toMatchObject({
      error: {
        code: "INTERNAL",
        message: "Unexpected error in mishandles. 2 of 3 orders are saved",
        outcome: "partial",
      },
    });
  });

  test("counts before a failure that the handler returns, when the promise had failed already", async () => {
    const { ended } = started(["mishandles", "failed-before-refusal"]);

    const { stderr, exitCode } = await ended;

    expect(JSON.parse(stderr)).toMatchObject({
      error: {
        code: "INTERNAL",
        message: "Unexpected error in mishandles. the order is closed",
        outcome: "not_applied",
      },
      meta: { warnings: [] },
    });
    expect(exitCode).toBe(5);
  });

  test("starts no handler when the Dependencies factory left it", async () => {
    const { ended } = started(["mishandles", "nothing"], { FIXTURE_FACTORY: "leaves an error" });

    const { stderr, exitCode } = await ended;

    expect(JSON.parse(stderr)).toMatchObject({
      error: { code: "INTERNAL", outcome: "not_started" },
    });
    expect(exitCode).toBe(5);
  });

  test("still disposes the Dependencies whose factory left it", async () => {
    const { ended } = started(["mishandles", "nothing"], {
      FIXTURE_FACTORY: "leaves an error",
      FIXTURE_DISPOSAL: "is announced",
    });

    const { stderr } = await ended;

    expect(stderr).toMatch(/^disposed\n\{"ok":false,.*\}\n$/u);
  });

  test("asks for no further page of --all", async () => {
    const { ended } = started(["forgets", "--all"]);

    const { stderr, exitCode } = await ended;

    expect(stderr).toMatch(ONE_ENVELOPE);
    expect(JSON.parse(stderr)).toMatchObject({ error: { code: "INTERNAL" } });
    expect(exitCode).toBe(5);
  });

  test("is printed by --debug before the Envelope", async () => {
    const { ended } = started(["mishandles", "pair", "--debug"]);

    const { stderr, exitCode } = await ended;

    const lines = stderr.trimEnd().split("\n");
    expect(JSON.parse(lines.at(-1) ?? "")).toMatchObject({ error: { code: "INTERNAL" } });
    expect(lines.filter((line) => line.startsWith("Error: "))).toEqual([
      "Error: the second request failed",
    ]);
    expect(exitCode).toBe(5);
  });
});

describe.concurrent(
  "an Uncaught error after the result is decided",
  ROOM_FOR_A_LOADED_MACHINE,
  () => {
    test("adds a warning while the Dependencies are disposed", async () => {
      const { ended } = started(["mishandles", "nothing"], { FIXTURE_DISPOSAL: "leaves an error" });

      const { stdout, stderr, exitCode } = await ended;

      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(JSON.parse(stdout)).toMatchObject({
        ok: true,
        data: null,
        meta: { warnings: [{ code: "UNCAUGHT_ERROR" }] },
      });
    });

    test("adds the warning to a failure that has the same code", async () => {
      const { ended } = started(["throws"], { FIXTURE_DISPOSAL: "leaves an error" });

      const { stderr, exitCode } = await ended;

      expect(JSON.parse(stderr)).toMatchObject({
        error: { code: "INTERNAL", message: "Unexpected error in throws" },
        meta: { warnings: [{ code: "UNCAUGHT_ERROR" }] },
      });
      expect(exitCode).toBe(5);
    });

    test("ends the process after the Envelope, without another word or exit code", async () => {
      const { ended } = started(["mishandles", "later"]);

      const { stdout, stderr, exitCode, signal } = await ended;

      expect({ stderr, exitCode, signal }).toEqual({ stderr: "", exitCode: 0, signal: null });
      expect(stdout).toMatch(/^\{"ok":true,.*\}\n$/u);
    });
  },
);

describe.concurrent(
  "an error that nobody handles, after the Run was stopped",
  ROOM_FOR_A_LOADED_MACHINE,
  () => {
    test.each(["floating", "pair", "event", "timer", "listener", "exit", "exit-of-endless"])(
      "costs neither the Envelope nor the exit code of the Deadline: %s",
      async (how) => {
        const { ended } = started(["drops", how, "--timeout", "2s"]);

        const { stderr, exitCode, signal } = await ended;

        expect({ exitCode, signal }).toEqual({ exitCode: 4, signal: null });
        expect(stderr).toMatch(ONE_ENVELOPE);
        expect(JSON.parse(stderr)).toMatchObject({
          error: { code: "DEADLINE_EXCEEDED", outcome: "unknown" },
        });
      },
    );

    test("leaves a success as it is, also when it comes after the Envelope", async () => {
      const { ended } = started(["drops", "after-success", "--debug", "--timeout", "2s"]);

      const { stdout, stderr, exitCode } = await ended;

      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(stdout).toMatch(/^started\n\{"ok":true,.*\}\n$/u);
    });

    test("does not hide that the result was lost, since nobody reads stdout any more", async () => {
      const { child, ended } = started(["drops", "after-success", "--timeout", "2s"]);
      await once(child.stdout, "data");
      child.stdout.destroy();

      const { stderr, exitCode, signal } = await ended;

      expect({ exitCode, signal }).toEqual({ exitCode: 141, signal: null });
      expect(JSON.parse(stderr)).toMatchObject({
        error: { code: "STDOUT_CLOSED", outcome: "applied", recovery: { strategy: "retry" } },
      });
    });

    test("does not hide a Run that could not answer", async () => {
      const { ended } = started(["drops", "unprintable", "--debug", "--timeout", "2s"]);

      const { stderr, exitCode } = await ended;

      expect(stderr).toContain("Error: unrelated to the stop");
      expect(exitCode).toBe(1);
    });

    test.each([
      { how: "floating", errors: ["the only one was cut off"] },
      { how: "pair", errors: ["the second was cut off", "the first was cut off"] },
    ])("is printed once by --debug, before the Envelope: $how", async ({ how, errors }) => {
      const { ended } = started(["drops", how, "--debug", "--timeout", "2s"]);

      const { stderr, exitCode } = await ended;

      const lines = stderr.trimEnd().split("\n");
      expect(JSON.parse(lines.at(-1) ?? "")).toMatchObject({
        error: { code: "DEADLINE_EXCEEDED" },
      });
      expect(lines.filter((line) => line.startsWith("Error: "))).toEqual(
        errors.map((error) => `Error: ${error}`),
      );
      expect(exitCode).toBe(4);
    });
  },
);

describe
  .skipIf(ON_WINDOWS)
  .concurrent("an error that nobody handles, after an Interrupt", ROOM_FOR_A_LOADED_MACHINE, () => {
    test.each(["floating", "pair"])(
      "costs neither the Envelope nor the exit code: %s",
      async (how) => {
        const { child, ended } = started(["drops", how]);
        await once(child.stdout, "data");

        child.kill("SIGINT");

        const { stderr, exitCode, signal } = await ended;
        expect({ exitCode, signal }).toEqual({ exitCode: 130, signal: null });
        expect(stderr).toMatch(ONE_ENVELOPE);
        expect(JSON.parse(stderr)).toMatchObject({ error: { code: "CANCELLED" } });
      },
    );
  });

import { spawn } from "node:child_process";
import { once } from "node:events";
import { rmSync } from "node:fs";
import process from "node:process";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildFixture, fixtureBinIn } from "./tests/build-fixture.ts";

const LONG_AFTER_THE_GRACE_PERIOD_MS = 60_000;
const ROOM_FOR_A_LOADED_MACHINE = { timeout: 2 * LONG_AFTER_THE_GRACE_PERIOD_MS };
const ON_WINDOWS = process.platform === "win32";
const ONE_ENVELOPE = /^\{"ok":false,.*\}\n$/u;

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

function started(argv: readonly string[]) {
  const child = spawn(process.execPath, [fixtureBinIn(built), ...argv], {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: LONG_AFTER_THE_GRACE_PERIOD_MS,
    killSignal: "SIGKILL",
  });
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

      expect(await ended).toMatchObject({ exitCode: 1, signal: null });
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

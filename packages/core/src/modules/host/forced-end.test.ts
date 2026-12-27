import { once } from "node:events";
import { rmSync } from "node:fs";
import process from "node:process";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildFixture } from "./tests/build-fixture.ts";
import { ROOM_FOR_A_LOADED_MACHINE, startFixture } from "./tests/start-fixture.ts";

const ON_WINDOWS = process.platform === "win32";

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

function started(argv: readonly string[]) {
  const child = startFixture(built, ["fetches", ...argv], {});
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const ended = once(child, "close").then(() => {
    const { exitCode, signalCode: signal } = child;
    return { stderr, exitCode, signal };
  });
  return { child, ended };
}

describe.concurrent(
  "a process that the framework ends right after requests of the app",
  ROOM_FOR_A_LOADED_MACHINE,
  () => {
    test.each([
      { cause: "an Uncaught error", argv: ["at-once"], exitCode: 5, code: "INTERNAL" },
      {
        cause: "the Deadline",
        argv: ["when-stopped", "--timeout", "2s"],
        exitCode: 4,
        code: "DEADLINE_EXCEEDED",
      },
    ])("has the exit code and the whole Envelope of $cause", async ({ argv, exitCode, code }) => {
      const { child, ended } = started(argv);
      child.stdout.resume();

      const { stderr, ...end } = await ended;

      expect(end).toEqual({ exitCode, signal: null });
      expect(stderr).toMatch(/^\{"ok":false,.*\}\n$/u);
      expect(JSON.parse(stderr)).toMatchObject({ error: { code } });
    });

    test("has the exit code of the answer it gave before them", async () => {
      const { child, ended } = started(["after-the-answer"]);
      child.stdout.resume();

      expect(await ended).toEqual({ stderr: "", exitCode: 0, signal: null });
    });

    test("has the exit code of an answer that nobody read", async () => {
      const { child, ended } = started(["after-the-answer"]);
      child.stdout.destroy();

      expect(await ended).toEqual({ stderr: "", exitCode: 141, signal: null });
    });

    test.skipIf(ON_WINDOWS)("has the exit code of an Interrupt", async () => {
      const { child, ended } = started(["when-stopped"]);
      await once(child.stdout, "data");
      child.stdout.resume();

      child.kill("SIGINT");

      const { stderr, ...end } = await ended;
      expect(end).toEqual({ exitCode: 130, signal: null });
      expect(JSON.parse(stderr)).toMatchObject({ error: { code: "CANCELLED" } });
    });
  },
);

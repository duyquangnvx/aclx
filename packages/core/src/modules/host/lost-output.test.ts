import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildFixture, fixtureBinIn } from "./tests/build-fixture.ts";
import {
  LONG_AFTER_THE_GRACE_PERIOD_MS,
  ROOM_FOR_A_LOADED_MACHINE,
  startFixture,
} from "./tests/start-fixture.ts";

const ON_WINDOWS = process.platform === "win32";
const LONGER_THAN_THE_FILE_MAY_GROW = "x".repeat(2000);

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

function started(argv: readonly string[], env: Readonly<Record<string, string>> = {}) {
  const child = startFixture(built, argv, env);
  const closed = once(child, "close");
  return {
    child,
    exitCode: async () => {
      await closed;
      return child.exitCode;
    },
  };
}

describe.concurrent("a reader of stdout that is gone", ROOM_FOR_A_LOADED_MACHINE, () => {
  test.each([
    { answer: "an Envelope of a read", argv: ["greet"] },
    { answer: "a bare value", argv: ["greet", "--value", "message"] },
    { answer: "a stream that waits", argv: ["streams", "--output", "-"] },
    { answer: "--help", argv: ["--help"] },
    { answer: "--version", argv: ["--version"] },
    { answer: "--context", argv: ["--context"] },
  ])("gives exit code 141 and nothing else for $answer", async ({ argv }) => {
    const { child, exitCode } = started(argv);
    child.stdout.destroy();

    expect(await text(child.stderr)).toBe("");
    expect(await exitCode()).toBe(141);
  });

  test("is a failure on stderr when the command may have changed something", async () => {
    const { child, exitCode } = started(["mishandles", "nothing"]);
    child.stdout.destroy();

    const stderr = await text(child.stderr);

    expect(stderr).toMatch(/^\{"ok":false,.*\}\n$/u);
    expect(JSON.parse(stderr)).toMatchObject({
      error: {
        code: "STDOUT_CLOSED",
        message: "stdout was closed before the whole result was written",
        outcome: "applied",
        recovery: { strategy: "reconcile" },
      },
      meta: { warnings: [] },
    });
    expect(await exitCode()).toBe(141);
  });

  test("ends a stream that yields for ever, once the reader has had enough", async () => {
    const { child, exitCode } = started(["floods", "--output", "-"]);
    await once(child.stdout, "data");
    child.stdout.destroy();

    expect(await text(child.stderr)).toBe("");
    expect(await exitCode()).toBe(141);
  });

  test("aborts signal, and closes the stream and the Dependencies before the failure", async () => {
    const { child, exitCode } = started(["tails", "--output", "-"], {
      FIXTURE_DISPOSAL: "is announced",
    });
    await once(child.stdout, "data");
    child.stdout.destroy();

    const [closed, disposed, envelope, ...rest] = (await text(child.stderr)).split("\n");

    expect([closed, disposed]).toEqual(["stream closed", "disposed"]);
    expect(JSON.parse(envelope ?? "")).toMatchObject({
      error: { code: "STDOUT_CLOSED", outcome: "applied", recovery: { strategy: "retry" } },
    });
    expect(rest).toEqual([""]);
    expect(await exitCode()).toBe(141);
  });
});

describe("a stdout that cannot be written", ROOM_FOR_A_LOADED_MACHINE, () => {
  test.each([
    { answer: "an Envelope", argv: ["greet"], outcome: "not_applied" },
    { answer: "a stream", argv: ["floods", "--output", "-"], outcome: "not_applied" },
    { answer: "the Envelope of a write", argv: ["mishandles", "nothing"], outcome: "applied" },
    { answer: "--context", argv: ["--context"], outcome: "not_applied" },
  ])("is ARTIFACT_WRITE_FAILED for $answer", ({ argv, outcome }) => {
    const readOnly = openSync(join(built, "package.json"), "r");
    const { stderr, status } = spawnSync(process.execPath, [fixtureBinIn(built), ...argv], {
      stdio: ["ignore", readOnly, "pipe"],
      encoding: "utf8",
      timeout: LONG_AFTER_THE_GRACE_PERIOD_MS,
    });
    closeSync(readOnly);

    expect(stderr).toMatch(/^\{"ok":false,.*\}\n$/u);
    expect(stderr).toMatch(/"message":"Could not write stdout \(E[A-Z]+\)"/u);
    expect(JSON.parse(stderr)).toMatchObject({ error: { code: "ARTIFACT_WRITE_FAILED", outcome } });
    expect(status).toBe(5);
  });

  test.skipIf(ON_WINDOWS)("is ARTIFACT_WRITE_FAILED when a file takes only a part", () => {
    const answer = join(built, "answer.json");
    const file = openSync(answer, "w");
    const argv = [fixtureBinIn(built), "echo", LONGER_THAN_THE_FILE_MAY_GROW];
    const { stderr, status } = spawnSync(
      "sh",
      ["-c", 'ulimit -f 1; exec "$@"', "sh", process.execPath, ...argv],
      {
        stdio: ["ignore", file, "pipe"],
        encoding: "utf8",
        timeout: LONG_AFTER_THE_GRACE_PERIOD_MS,
      },
    );
    closeSync(file);

    const { size } = statSync(answer);
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(LONGER_THAN_THE_FILE_MAY_GROW.length);
    expect(JSON.parse(stderr)).toMatchObject({
      error: { code: "ARTIFACT_WRITE_FAILED", message: "Could not write stdout (EFBIG)" },
    });
    expect(status).toBe(5);
  });
});

describe.concurrent("a reader of stderr that is gone", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("leaves the exit code of the failure", async () => {
    const { child, exitCode } = started(["throws", "--debug"]);
    child.stderr.destroy();

    expect(await text(child.stdout)).toBe("");
    expect(await exitCode()).toBe(5);
  });

  test("leaves a success that lost only its diagnostics", async () => {
    const { child, exitCode } = started(["warns", "--value", "message", "--verbose"]);
    child.stderr.destroy();

    expect(await text(child.stdout)).toBe("hello\n");
    expect(await exitCode()).toBe(0);
  });
});

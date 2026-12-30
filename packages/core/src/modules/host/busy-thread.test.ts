import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { buffer, text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildFixture, fixtureBinIn } from "./tests/build-fixture.ts";
import { ROOM_FOR_A_LOADED_MACHINE, startFixture } from "./tests/start-fixture.ts";

const ON_WINDOWS = process.platform === "win32";
const TERMINAL_OF_THE_SYSTEM = "/usr/bin/script";
const MORE_THAN_A_PIPE_HOLDS = 3_000_000;
const TIME_TO_FILL_THE_PIPE_MS = 500;

let built = "";
let directory = "";

beforeAll(() => {
  if (ON_WINDOWS) return;
  built = buildFixture();
  directory = mkdtempSync(join(tmpdir(), "aclx-busy-thread-"));
});

afterAll(() => {
  if (ON_WINDOWS) return;
  rmSync(built, { recursive: true, force: true });
  rmSync(directory, { recursive: true, force: true });
});

function pipeThatNobodyWritesTo(name: string): string {
  const path = join(directory, name);
  execFileSync("mkfifo", [path]);
  return path;
}

function inATerminal(command: string): string[] {
  return process.platform === "darwin"
    ? ["-q", "/dev/null", "/bin/sh", "-c", command]
    : ["-qec", command, "/dev/null"];
}

async function endOf(argv: readonly string[]) {
  const child = startFixture(built, argv);
  const ended = once(child, "close");
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  await ended;
  return { stdout, stderr, exitCode: child.exitCode, signal: child.signalCode };
}

describe.skipIf(ON_WINDOWS).concurrent("a busy thread of Node", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("does not hold back the end of a process whose framework reads the pipe", async () => {
    const pipe = pipeThatNobodyWritesTo("document");

    const { stderr, exitCode, signal } = await endOf(["echo", "--input", pipe, "--timeout", "2s"]);

    expect({ exitCode, signal }).toEqual({ exitCode: 4, signal: null });
    expect(JSON.parse(stderr)).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
  });

  test.each([
    { listener: "runs", flags: [] },
    { listener: "throws", flags: ["--throws"] },
  ])(
    "does not hold back a process whose handler reads the pipe, when an exit listener $listener",
    async ({ listener, flags }) => {
      const pipe = pipeThatNobodyWritesTo(`handler-${listener}`);

      const { stdout, stderr, exitCode } = await endOf([
        "stalls",
        pipe,
        ...flags,
        "--timeout",
        "2s",
      ]);

      expect(exitCode).toBe(4);
      expect(JSON.parse(stderr)).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
      expect(stdout).toBe("left\n");
    },
  );

  test("does not hold back a process whose handler hashes", async () => {
    const { stderr, exitCode } = await endOf(["hashes", "--timeout", "2s"]);

    expect(exitCode).toBe(4);
    expect(JSON.parse(stderr)).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
  });

  test("leaves only the Envelope on stderr when the working directory is gone", async () => {
    const pipe = pipeThatNobodyWritesTo("adrift");

    const { stderr, exitCode } = await endOf(["stalls", pipe, "--adrift", "--timeout", "2s"]);

    expect(exitCode).toBe(4);
    expect(JSON.parse(stderr)).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
  });

  test("gives the terminal back in line mode", async () => {
    const pipe = pipeThatNobodyWritesTo("terminal");
    const cli = `'${process.execPath}' '${fixtureBinIn(built)}' stalls '${pipe}' --raw --timeout 2s`;
    const terminal = spawn(TERMINAL_OF_THE_SYSTEM, inATerminal(`${cli}; echo "exit $?"; stty -a`), {
      stdio: ["ignore", "pipe", "ignore"],
    });

    const shown = await text(terminal.stdout);

    expect(shown).toContain("exit 4");
    expect(shown).toMatch(/\sicanon/);
  });

  test("does not cut off what the next program writes to the same pipe", async () => {
    const pipe = pipeThatNobodyWritesTo("shared");
    const script = `"$0" "$@"; echo next >&2; head -c ${String(MORE_THAN_A_PIPE_HOLDS)} /dev/zero`;
    const argv = [fixtureBinIn(built), "echo", "--input", pipe, "--timeout", "2s"];
    const shell = spawn("/bin/sh", ["-c", script, process.execPath, ...argv], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    for await (const line of createInterface({ input: shell.stderr })) if (line === "next") break;
    await sleep(TIME_TO_FILL_THE_PIPE_MS);

    expect((await buffer(shell.stdout)).length).toBe(MORE_THAN_A_PIPE_HOLDS);
  });
});

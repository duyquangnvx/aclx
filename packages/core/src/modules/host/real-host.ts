import { randomUUIDv7 } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname } from "node:path";
import process from "node:process";
import { buffer } from "node:stream/consumers";
import { setImmediate as eventLoopTurn, setTimeout as sleep } from "node:timers/promises";
import { isatty } from "node:tty";

import type { Host, Interrupt } from "./host.ts";
import { findPackageRoot } from "./package-root.ts";

const STDIN_FD = 0;
const STDOUT_FD = 1;
const STDERR_FD = 2;
const INTERRUPTS: readonly Interrupt[] = ["SIGINT", "SIGTERM"];
const TIME_TO_READ_THE_OUTPUT_MS = 2000;

async function writtenOut(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    stream.once("error", () => {
      resolve();
    });
    stream.write("", () => {
      resolve();
    });
  });
}

async function drained(stream: NodeJS.WriteStream): Promise<void> {
  if (stream.writableNeedDrain) {
    await new Promise<void>((resolve) => {
      stream.once("drain", resolve);
    });
  }
  await eventLoopTurn();
}

async function queueEmptied(stream: NodeJS.WriteStream): Promise<void> {
  if (stream.writableLength === 0) return;
  await new Promise<void>((resolve) => {
    stream.write("", () => {
      resolve();
    });
  });
}

async function outputReadOrTimeUp(): Promise<void> {
  const read = Promise.all([queueEmptied(process.stdout), queueEmptied(process.stderr)]);
  await Promise.race([read, sleep(TIME_TO_READ_THE_OUTPUT_MS, undefined, { ref: false })]);
}

export function createRealHost(): Host {
  return {
    argv: process.argv.slice(2),
    env: process.env,
    cwd: process.cwd(),
    tmpdir: tmpdir(),
    home: homedir(),
    platform: process.platform,
    packageRoot: () => {
      const [, entry] = process.argv;
      return entry === undefined ? null : findPackageRoot(dirname(realpathSync(entry)));
    },
    stdin: {
      isTTY: isatty(STDIN_FD),
      bytes: async () => new Uint8Array(await buffer(process.stdin)),
    },
    stdout: {
      isTTY: isatty(STDOUT_FD),
      write: (chunk) => void process.stdout.write(chunk),
      drained: async () => drained(process.stdout),
    },
    stderr: { isTTY: isatty(STDERR_FD), write: (chunk) => void process.stderr.write(chunk) },
    now: () => Date.now(),
    runId: () => randomUUIDv7(),
    setExitCode: (code) => {
      process.exitCode = code;
    },
    onInterrupt: (listener) => {
      for (const signal of INTERRUPTS) process.on(signal, listener);
      return {
        [Symbol.dispose]: () => {
          void outputReadOrTimeUp().then(() => {
            for (const signal of INTERRUPTS) process.off(signal, listener);
          });
        },
      };
    },
    end: async () => {
      await Promise.all([writtenOut(process.stdout), writtenOut(process.stderr)]);
      // oxlint-disable-next-line local/no-process -- Work the framework stopped waiting for keeps the process alive, and both streams have been written out.
      process.exit();
    },
    runHandler: async (run) => run(),
  };
}

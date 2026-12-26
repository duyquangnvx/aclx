import { randomUUIDv7 } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname } from "node:path";
import process from "node:process";
import { buffer } from "node:stream/consumers";
import { setImmediate as eventLoopTurn, setTimeout as sleep } from "node:timers/promises";
import { isatty } from "node:tty";

import { type Host, INTERRUPTS, type PayloadStream, type UncaughtErrors } from "./host.ts";
import { findPackageRoot } from "./package-root.ts";

const STDIN_FD = 0;
const STDOUT_FD = 1;
const STDERR_FD = 2;
const TIME_TO_READ_THE_OUTPUT_MS = 2000;

async function queueEmptied(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    stream.write("", () => {
      resolve();
    });
  });
}

function ignoreClosedReader(): void {}

async function writtenOut(stream: NodeJS.WriteStream): Promise<void> {
  stream.on("error", ignoreClosedReader);
  await queueEmptied(stream);
}

async function drained(stream: NodeJS.WriteStream): Promise<void> {
  if (stream.writableNeedDrain) {
    await new Promise<void>((resolve) => {
      stream.once("drain", resolve);
    });
  }
  await eventLoopTurn();
}

function stdoutStream(): PayloadStream {
  return {
    isTTY: isatty(STDOUT_FD),
    write: (chunk) => void process.stdout.write(chunk),
    drained: async () => drained(process.stdout),
  };
}

async function outputReadOrTimeUp(): Promise<void> {
  const queued = [process.stdout, process.stderr].filter((stream) => stream.writableLength > 0);
  const read = Promise.all(queued.map(queueEmptied));
  await Promise.race([read, sleep(TIME_TO_READ_THE_OUTPUT_MS, undefined, { ref: false })]);
}

function ignoreLateHandler(): void {}

function uncaughtErrors(): UncaughtErrors {
  const raised: unknown[] = [];
  let listener: ((error: unknown) => void) | undefined;
  const hear = (error: unknown): void => {
    raised.push(error);
    listener?.(error);
  };
  const restore = (): void => {
    process.off("uncaughtException", hear);
    process.off("rejectionHandled", ignoreLateHandler);
  };
  const leaveLostOutputToNode = (output: NodeJS.WriteStream): void => {
    output.on("error", (error) => {
      if (output.listenerCount("error") > 1) return;
      restore();
      throw error;
    });
  };
  return {
    listen: (heard) => {
      listener = heard;
      process.on("uncaughtException", hear);
      process.on("rejectionHandled", ignoreLateHandler);
      leaveLostOutputToNode(process.stdout);
      leaveLostOutputToNode(process.stderr);
    },
    raised: async () => {
      await eventLoopTurn();
      return [...raised];
    },
    restore,
  };
}

function exit(): never {
  // oxlint-disable-next-line local/no-process -- Work the framework stopped waiting for keeps the process alive, and both streams have been written out.
  process.exit();
}

function exitEvenIfAnExitListenerThrows(): never {
  try {
    exit();
  } catch {
    exit();
  }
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
    stdout: stdoutStream(),
    stderr: { isTTY: isatty(STDERR_FD), write: (chunk) => void process.stderr.write(chunk) },
    uncaught: uncaughtErrors(),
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
      exitEvenIfAnExitListenerThrows();
    },
    runHandler: async (run) => run(),
  };
}

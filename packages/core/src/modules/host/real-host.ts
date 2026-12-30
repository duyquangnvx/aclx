import { randomUUIDv7 } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname } from "node:path";
import process from "node:process";
import { addAbortSignal } from "node:stream";
import { buffer } from "node:stream/consumers";
import { setImmediate as eventLoopTurn, setTimeout as sleep } from "node:timers/promises";
import { isatty } from "node:tty";
import { setFlagsFromString } from "node:v8";

import {
  type Host,
  INTERRUPTS,
  type OutputFailure,
  type PayloadStream,
  type UncaughtErrors,
} from "./host.ts";
import { findPackageRoot } from "./package-root.ts";

const STDIN_FD = 0;
const STDOUT_FD = 1;
const STDERR_FD = 2;
const TIME_TO_READ_THE_OUTPUT_MS = 2000;
const CLOSED_BY_ITS_READER = "EPIPE";
const LAST_NODE_MAJOR_THAT_CRASHES = 26;

async function queueEmptied(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    stream.write("", () => {
      resolve();
    });
  });
}

function outputFailure(error: unknown): OutputFailure {
  const closed = error instanceof Error && "code" in error && error.code === CLOSED_BY_ITS_READER;
  return closed ? { kind: "closed" } : { kind: "failed", cause: error };
}

function stdoutStream(): PayloadStream {
  const { stdout } = process;
  const { promise: failed, resolve: fail } = Promise.withResolvers<OutputFailure>();
  let failure: OutputFailure | null = null;
  const notice = (error: unknown): void => {
    if (error === null || error === undefined || failure !== null) return;
    failure = outputFailure(error);
    fail(failure);
  };
  const writeWholeToFile = (chunk: string | Uint8Array): void => {
    try {
      writeFileSync(STDOUT_FD, chunk);
    } catch (error) {
      notice(error);
    }
  };
  stdout.on("error", notice);
  return {
    isTTY: isatty(STDOUT_FD),
    write:
      stdout instanceof Socket ? (chunk) => void stdout.write(chunk, notice) : writeWholeToFile,
    drained: async () => {
      if (failure === null && stdout.writableNeedDrain) {
        const drain = new Promise<void>((resolve) => {
          stdout.once("drain", resolve);
        });
        await Promise.race([drain, failed]);
      }
      await eventLoopTurn();
    },
    written: async () => {
      await queueEmptied(stdout);
      return failure;
    },
    failed,
  };
}

function ignoreLostDiagnostics(): void {}

function stderrStream(): Host["stderr"] {
  const { stderr } = process;
  stderr.on("error", ignoreLostDiagnostics);
  return { isTTY: isatty(STDERR_FD), write: (chunk) => void stderr.write(chunk) };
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
  return {
    listen: (heard) => {
      listener = heard;
      process.on("uncaughtException", hear);
      process.on("rejectionHandled", ignoreLateHandler);
    },
    raised: async () => {
      await eventLoopTurn();
      return [...raised];
    },
    restore,
  };
}

function keepV8FromSchedulingDuringExit(): void {
  if (process.platform !== "win32") return;
  if (Number.parseInt(process.versions.node, 10) > LAST_NODE_MAJOR_THAT_CRASHES) return;
  // On Windows, Node before 24.20.0 and 26.7.0 crashes when V8 starts this timer during `process.exit()`, as it does soon after a few calls of `fetch`: https://github.com/nodejs/node/pull/61999. Remove this once `engines` excludes them.
  setFlagsFromString("--wasm-caching-timeout-ms=0");
}

function exit(): never {
  keepV8FromSchedulingDuringExit();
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
      bytes: async (signal) => new Uint8Array(await buffer(addAbortSignal(signal, process.stdin))),
    },
    stdout: stdoutStream(),
    stderr: stderrStream(),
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
      await Promise.all([queueEmptied(process.stdout), queueEmptied(process.stderr)]);
      exitEvenIfAnExitListenerThrows();
    },
    useProxy: async (note) => {
      const { useProxy } = await import("./proxy.ts");
      return useProxy(process.env, note);
    },
    npm: async (args, signal) => {
      const { runNpm } = await import("./npm.ts");
      return runNpm(process.execPath, args, signal);
    },
    runHandler: async (run) => run(),
  };
}

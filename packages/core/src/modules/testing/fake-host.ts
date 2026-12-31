import { AsyncLocalStorage } from "node:async_hooks";
import { Buffer } from "node:buffer";

import type { Host, Interrupt } from "../host/host.ts";

export const FIXED_TIME: number = Date.UTC(2026, 0, 1);
const PLATFORM = "linux";
const NODE = "/usr/bin/node";
const TIMESTAMP_HEX_DIGITS = 12;
const SEQUENCE_HEX_DIGITS = 12;

export type FakeHost = Host & {
  readonly stdoutText: () => string;
  readonly stderrText: () => string;
  readonly exitCode: () => number;
};

function uuidv7At(time: number, sequence: number): string {
  const timestamp = time.toString(16).padStart(TIMESTAMP_HEX_DIGITS, "0");
  const tail = sequence.toString(16).padStart(SEQUENCE_HEX_DIGITS, "0");
  return `${timestamp.slice(0, 8)}-${timestamp.slice(8)}-7000-8000-${tail}`;
}

async function drained(): Promise<void> {}

const NEVER_FAILS = new Promise<never>(() => {});

/** Called when the Run starts to listen for Interrupts, with the function that sends it one. The Run hears it in its own async context, wherever the test calls that function. */
export type Interrupts = (send: (signal: Interrupt) => void) => void;

type FakeHostOptions = {
  readonly argv: readonly string[];
  readonly packageRoot: string | null;
  readonly nextSequence: () => number;
  readonly stdin: string | Uint8Array;
  readonly cwd: string;
  readonly tmpdir: string;
  readonly home: string;
  readonly env: Readonly<Record<string, string>>;
  readonly now: number;
  readonly tty: boolean;
  readonly interrupts?: Interrupts | undefined;
};

export function createFakeHost({
  argv,
  packageRoot,
  nextSequence,
  stdin,
  cwd,
  tmpdir,
  home,
  env,
  now,
  tty,
  interrupts,
}: FakeHostOptions): FakeHost {
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let exitCode = 0;
  return {
    argv,
    env,
    cwd,
    tmpdir,
    home,
    platform: PLATFORM,
    packageRoot: () => packageRoot,
    stdin: {
      isTTY: tty,
      bytes: async () =>
        typeof stdin === "string" ? new TextEncoder().encode(stdin) : new Uint8Array(stdin),
    },
    stdout: {
      isTTY: tty,
      write: (chunk) => void stdout.push(Buffer.from(chunk)),
      drained,
      written: async () => null,
      failed: NEVER_FAILS,
    },
    stderr: { isTTY: tty, write: (chunk) => void stderr.push(Buffer.from(chunk)) },
    uncaught: { listen: () => {}, raised: async () => [], restore: () => {} },
    now: () => now,
    runId: () => uuidv7At(now, nextSequence()),
    setExitCode: (code) => {
      exitCode = code;
    },
    onInterrupt: (listener) => {
      interrupts?.(AsyncLocalStorage.bind(listener));
      return { [Symbol.dispose]: () => {} };
    },
    end: async () => {},
    useProxy: async () => null,
    npm: async () => ({ kind: "absent", node: NODE }),
    stdoutText: () => Buffer.concat(stdout).toString("utf8"),
    stderrText: () => Buffer.concat(stderr).toString("utf8"),
    exitCode: () => exitCode,
  };
}

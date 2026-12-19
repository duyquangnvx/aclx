import { Buffer } from "node:buffer";

import type { Host } from "../../host/host.ts";

const FIXED_TIME = Date.UTC(2026, 0, 1);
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

type FakeHostOptions = {
  readonly argv: readonly string[];
  readonly packageRoot: string | null;
  readonly nextSequence: () => number;
  readonly stdin: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
};

export function createFakeHost({
  argv,
  packageRoot,
  nextSequence,
  stdin,
  cwd,
  env,
}: FakeHostOptions): FakeHost {
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let exitCode = 0;
  return {
    argv,
    env,
    cwd,
    packageRoot: () => packageRoot,
    stdin: { isTTY: false, text: async () => stdin },
    stdout: { isTTY: false, write: (chunk) => void stdout.push(Buffer.from(chunk)) },
    stderr: { isTTY: false, write: (chunk) => void stderr.push(Buffer.from(chunk)) },
    now: () => FIXED_TIME,
    runId: () => uuidv7At(FIXED_TIME, nextSequence()),
    setExitCode: (code) => {
      exitCode = code;
    },
    stdoutText: () => Buffer.concat(stdout).toString("utf8"),
    stderrText: () => Buffer.concat(stderr).toString("utf8"),
    exitCode: () => exitCode,
  };
}

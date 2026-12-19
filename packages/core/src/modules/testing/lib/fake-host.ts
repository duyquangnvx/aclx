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
  readonly stdin: string | Uint8Array;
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
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  return {
    argv,
    env,
    cwd,
    packageRoot: () => packageRoot,
    stdin: {
      isTTY: false,
      bytes: async () => (typeof stdin === "string" ? new TextEncoder().encode(stdin) : stdin),
    },
    stdout: { isTTY: false, write: (text) => void (stdout += text) },
    stderr: { isTTY: false, write: (text) => void (stderr += text) },
    now: () => FIXED_TIME,
    runId: () => uuidv7At(FIXED_TIME, nextSequence()),
    setExitCode: (code) => {
      exitCode = code;
    },
    stdoutText: () => stdout,
    stderrText: () => stderr,
    exitCode: () => exitCode,
  };
}

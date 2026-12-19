import type { Host } from "../../host/host.ts";
import { catchStrayOutput } from "../../host/stray-output.ts";

export const FIXED_TIME: number = Date.UTC(2026, 0, 1);
const PLATFORM = "linux";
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
  readonly home: string;
  readonly env: Readonly<Record<string, string>>;
  readonly now: number;
  readonly tty: boolean;
};

export function createFakeHost({
  argv,
  packageRoot,
  nextSequence,
  stdin,
  cwd,
  home,
  env,
  now,
  tty,
}: FakeHostOptions): FakeHost {
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  return {
    argv,
    env,
    cwd,
    home,
    platform: PLATFORM,
    packageRoot: () => packageRoot,
    stdin: { isTTY: tty, text: async () => stdin },
    stdout: { isTTY: tty, write: (text) => void (stdout += text) },
    stderr: { isTTY: tty, write: (text) => void (stderr += text) },
    now: () => now,
    runId: () => uuidv7At(now, nextSequence()),
    setExitCode: (code) => {
      exitCode = code;
    },
    runHandler: catchStrayOutput,
    stdoutText: () => stdout,
    stderrText: () => stderr,
    exitCode: () => exitCode,
  };
}

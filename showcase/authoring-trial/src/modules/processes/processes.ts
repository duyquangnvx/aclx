import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";

const STOP_SIGNAL = "SIGTERM";
const KILL_SIGNAL = "SIGKILL";
const KILL_AFTER_MS = 10_000;

export interface Call {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

export interface Finished {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
}

/** Runs a program with no standard input and writes both of its outputs to files. */
export async function runToFiles(
  { command, args, cwd, env, timeoutMs }: Call,
  stdoutPath: string,
  stderrPath: string,
): Promise<Finished> {
  const startedAt = performance.now();
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const stdout = createWriteStream(stdoutPath);
  const stderr = createWriteStream(stderrPath);
  child.stdout.pipe(stdout);
  child.stderr.pipe(stderr);
  let timedOut = false;
  const timers =
    timeoutMs === undefined
      ? []
      : [
          setTimeout(() => {
            timedOut = true;
            child.kill(STOP_SIGNAL);
          }, timeoutMs),
          setTimeout(() => child.kill(KILL_SIGNAL), timeoutMs + KILL_AFTER_MS),
        ];
  try {
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    await Promise.all([finished(stdout), finished(stderr)]);
    return { exitCode, timedOut, durationMs: Math.round(performance.now() - startedAt) };
  } finally {
    for (const timer of timers) clearTimeout(timer);
  }
}

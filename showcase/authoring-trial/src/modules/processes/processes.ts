import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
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
  readonly dialogue?: Dialogue;
}

/** What is said to a program that reads lines: `opening` first, then whatever `hears` returns for a line it writes. Null ends it. */
export interface Dialogue {
  readonly opening: string;
  readonly hears: (line: string) => Promise<{ readonly says: string | null } | undefined>;
}

export interface Finished {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
}

async function talk(child: ChildProcessWithoutNullStreams, dialogue: Dialogue): Promise<void> {
  child.stdin.write(`${dialogue.opening}\n`);
  for await (const line of createInterface({ input: child.stdout })) {
    const answer = await dialogue.hears(line);
    if (answer === undefined) continue;
    if (answer.says === null) child.stdin.end();
    else child.stdin.write(`${answer.says}\n`);
  }
}

/** Runs a program and writes both of its outputs to files. Without a `dialogue` it has no standard input. */
export async function runToFiles(
  { command, args, cwd, env, timeoutMs, dialogue }: Call,
  stdoutPath: string,
  stderrPath: string,
): Promise<Finished> {
  const startedAt = performance.now();
  const child = spawn(command, args, { cwd, env, stdio: "pipe" });
  const stdout = createWriteStream(stdoutPath);
  const stderr = createWriteStream(stderrPath);
  child.stdout.pipe(stdout);
  child.stderr.pipe(stderr);
  if (dialogue === undefined) child.stdin.end();
  const talked = dialogue === undefined ? undefined : talk(child, dialogue);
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
    await Promise.all([finished(stdout), finished(stderr), talked]);
    return { exitCode, timedOut, durationMs: Math.round(performance.now() - startedAt) };
  } finally {
    for (const timer of timers) clearTimeout(timer);
  }
}

import { type ChildProcessByStdio, spawn } from "node:child_process";
import process from "node:process";
import type { Readable } from "node:stream";
import { text } from "node:stream/consumers";

import { fixtureBinIn } from "./build-fixture.ts";

export const LONG_AFTER_THE_GRACE_PERIOD_MS = 60_000;

export const ROOM_FOR_A_LOADED_MACHINE = { timeout: 2 * LONG_AFTER_THE_GRACE_PERIOD_MS };

/** Starts the fixture CLI that `buildFixture` built, as a process whose stdout and stderr the test reads. */
export function startFixture(
  built: string,
  argv: readonly string[],
  env: Readonly<Record<string, string>> = {},
): ChildProcessByStdio<null, Readable, Readable> {
  return spawn(process.execPath, [fixtureBinIn(built), ...argv], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...env },
    timeout: LONG_AFTER_THE_GRACE_PERIOD_MS,
    killSignal: "SIGKILL",
  });
}

type Ran = { readonly output: string; readonly envelope: unknown };

/** Runs that CLI until its process ends, and gives all that it wrote and the Envelope in it. */
export async function runFixture(
  built: string,
  argv: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<Ran> {
  const child = startFixture(built, argv, env);
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  const [last = ""] = `${stderr}${stdout}`.trimEnd().split("\n").slice(-1);
  return { output: `${stdout}${stderr}`, envelope: JSON.parse(last) as unknown };
}

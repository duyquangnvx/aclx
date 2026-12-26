import { type ChildProcessByStdio, spawn } from "node:child_process";
import process from "node:process";
import type { Readable } from "node:stream";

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

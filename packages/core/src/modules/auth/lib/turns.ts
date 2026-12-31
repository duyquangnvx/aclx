import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { type Attempt, failed, needsPerson, type Unusable } from "../../envelope/attempt.ts";
import { pause } from "../../host/pause.ts";
import { couldNotWrite, DIRECTORY_MODE } from "../../workspace/workspace.ts";

const EXTENSION = ".lock";
const TRY_AGAIN_MS = 50;
const LONGEST_WAIT_MS = 30_000;

const SQLITE_BUSY = 5;
const PRIMARY_CODE = 0xff;

const FAILS_ON_A_READ_ONLY_FILE = "PRAGMA user_version = 1";

const sqliteErrorSchema = z.object({ errcode: z.number() });

/** Why no turn came: another process still had it at the last try, or the signal was aborted before the first one. */
type NoTurn = "busy" | "stopped";

/**
 * Turns that the processes of one machine take under a name. `take` waits until no other process has the turn, and
 * disposing what it gives passes the turn on. It gives up when the signal is aborted or a long wait is over. The
 * operating system holds each turn as a lock on a file, so it ends with the process that has it, however that dies, and
 * is never taken away from one that is only slow. A problem with that file names its path.
 */
export interface Turns {
  take(name: string, signal: AbortSignal): Promise<Attempt<Disposable, Unusable | NoTurn>>;
}

function isBusy(thrown: unknown): boolean {
  const { data } = sqliteErrorSchema.safeParse(thrown);
  return data !== undefined && (data.errcode & PRIMARY_CODE) === SQLITE_BUSY;
}

function locked(path: string): Disposable | null {
  const database = new DatabaseSync(path, { timeout: 0 });
  try {
    database.exec(`PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE; ${FAILS_ON_A_READ_ONLY_FILE}`);
  } catch (thrown) {
    database.close();
    if (isBusy(thrown)) return null;
    throw thrown;
  }
  return {
    [Symbol.dispose]: () => {
      database.close();
    },
  };
}

/** Opens the turns whose files are in this directory, without touching the disk. */
export function openTurns(directory: string): Turns {
  return {
    take: async (name, signal) => {
      const path = join(directory, `${name}${EXTENSION}`);
      const until = performance.now() + LONGEST_WAIT_MS;
      try {
        await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
        for (let hasTried = false; ; hasTried = true) {
          if (signal.aborted) return failed(hasTried ? "busy" : "stopped");
          const turn = locked(path);
          if (turn !== null) return { ok: true, value: turn };
          if (performance.now() >= until) return failed("busy");
          await pause(TRY_AGAIN_MS, signal);
        }
      } catch (cause) {
        const message = `${couldNotWrite(path, cause)}. Ask the user to make it writable`;
        return failed(needsPerson(message));
      }
    },
  };
}

import { type FileHandle, open, rename, rm } from "node:fs/promises";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";

export const FILE_MODE = 0o600;

const RENAME_ATTEMPTS = 5;
const REMOVE_RETRIES = 5;
const RENAME_BACKOFF_MS = 20;
const TRANSIENT_RENAME_CODES: ReadonlySet<string> = new Set(["EPERM", "EACCES", "EBUSY"]);

export type WritableContent = Uint8Array | Readable;

/** The handler's stream failed while it was being written, rather than the file system. */
export class ContentStreamError extends Error {
  constructor(cause: unknown) {
    super("The returned stream failed while it was written", { cause });
  }
}

export function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

export function couldNotWrite(target: string, cause: unknown): string {
  const code = errorCode(cause);
  return `Could not write ${target}${code === undefined ? "" : ` (${code})`}`;
}

async function* guarded(source: Readable): AsyncGenerator {
  try {
    yield* source;
  } catch (error) {
    throw new ContentStreamError(error);
  }
}

/** Renames `from` to `to`, retrying a bounded number of times while Windows reports the path as busy. Makes no attempt once `over` is aborted. */
export async function renameWithRetry(
  from: string,
  to: string,
  over?: AbortSignal,
  attempt = 1,
): Promise<void> {
  over?.throwIfAborted();
  try {
    await rename(from, to);
  } catch (error) {
    const code = errorCode(error);
    if (attempt >= RENAME_ATTEMPTS || code === undefined || !TRANSIENT_RENAME_CODES.has(code)) {
      throw error;
    }
    await sleep(RENAME_BACKOFF_MS * attempt);
    await renameWithRetry(from, to, over, attempt + 1);
  }
}

async function fill(
  file: FileHandle,
  content: WritableContent,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (content instanceof Uint8Array) {
    try {
      await file.writeFile(content);
      await file.sync();
    } finally {
      await file.close();
    }
  } else {
    await pipeline(guarded(content), file.createWriteStream({ flush: true }), { signal });
  }
}

export type AtomicWrite =
  | { readonly ok: true }
  | { readonly ok: false; readonly cause: unknown; readonly temporaryLeft: boolean };

/** Creates `temporary`, writes content to it, flushes it to disk and renames it to `target`; once `over` is aborted, it neither creates the one nor replaces the other. It never throws: a failure is returned, and `temporary` is removed again unless `temporaryLeft` says otherwise. */
export async function writeAtomically(
  temporary: string,
  target: string,
  content: WritableContent,
  over?: AbortSignal,
): Promise<AtomicWrite> {
  let file: FileHandle;
  try {
    over?.throwIfAborted();
    file = await open(temporary, "wx", FILE_MODE);
  } catch (cause) {
    return { ok: false, cause, temporaryLeft: false };
  }
  try {
    await fill(file, content, over);
    await renameWithRetry(temporary, target, over);
    return { ok: true };
  } catch (cause) {
    const temporaryLeft = !(await removed(temporary));
    return { ok: false, cause, temporaryLeft };
  }
}

/** Removes `path` if it exists and resolves whether nothing is left there. */
export async function removed(path: string, recursive = false): Promise<boolean> {
  try {
    await rm(path, { recursive, force: true, maxRetries: REMOVE_RETRIES });
    return true;
  } catch {
    return false;
  }
}

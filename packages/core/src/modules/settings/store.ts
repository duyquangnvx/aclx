import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";

import type { z } from "zod";

import type { Refusal } from "../envelope/refusal.ts";
import {
  couldNotWrite,
  DIRECTORY_MODE,
  errorCode,
  writeAtomically,
} from "../workspace/workspace.ts";

/** Why a person has to look at a file of the configuration directory. */
export type Unusable = Extract<Refusal, { readonly code: "USER_ACTION_REQUIRED" }>;

export type Failed<P> = { readonly ok: false; readonly problem: P };

export type Attempt<T, P = Unusable> = { readonly ok: true; readonly value: T } | Failed<P>;

const EXTENSION = ".json";
const ROOM_FOR_A_FILE = new TextEncoder().encode(" ".repeat(16 * 1024));

export function failed<P>(problem: P): Failed<P> {
  return { ok: false, problem };
}

export function needsPerson(message: string): Unusable {
  return { code: "USER_ACTION_REQUIRED", message, details: null };
}

/** The error's code in parentheses, as a message about a path ends. */
export function because(cause: unknown): string {
  return `(${errorCode(cause) ?? "unknown cause"})`;
}

function unreadable(path: string, cause: unknown): Unusable {
  return needsPerson(`Could not read ${path} ${because(cause)}. Ask the user to make it readable`);
}

function parsed<T>(text: string, schema: z.ZodType<T>): T | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  return schema.safeParse(json).data ?? null;
}

async function contentOf(path: string): Promise<Uint8Array | null> {
  try {
    return await readFile(path);
  } catch (cause) {
    if (errorCode(cause) === "ENOENT") return null;
    throw cause;
  }
}

/** JSON files of one kind in one directory, each under a name. A problem with a file is an `Attempt` that failed and names its path. `names` is sorted, and empty when there is no directory. `read` gives null when there is no such file. `write` replaces a file in one step and creates the directory, and `writable` finds out whether that would work by doing it: it puts some bytes on the disk and replaces the file with what it holds, so only the one process that may change the file calls it. `remove` takes a file away whatever it holds, and says whether there was one. */
export interface Store<T> {
  names(): Promise<Attempt<readonly string[]>>;
  read(name: string): Promise<Attempt<T | null>>;
  write(name: string, value: T): Promise<Attempt<null>>;
  writable(name: string): Promise<Attempt<null>>;
  remove(name: string): Promise<Attempt<boolean>>;
}

/** Opens a store without touching the disk; `holds` says in a message what each of its files should hold. */
export function openStore<T>(directory: string, holds: string, schema: z.ZodType<T>): Store<T> {
  const pathOf = (name: string): string => join(directory, `${name}${EXTENSION}`);

  const temporaryPath = (): string => join(directory, `.${randomUUID()}.tmp`);

  const replace = async (path: string, content: Uint8Array): Promise<void> => {
    await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
    const written = await writeAtomically(temporaryPath(), path, content);
    if (!written.ok) throw written.cause;
  };

  const writing = async (name: string, work: () => Promise<void>): Promise<Attempt<null>> => {
    try {
      await work();
      return { ok: true, value: null };
    } catch (cause) {
      const message = `${couldNotWrite(pathOf(name), cause)}. Ask the user to make it writable`;
      return failed(needsPerson(message));
    }
  };

  return {
    names: async () => {
      try {
        const files = await readdir(directory);
        const names = files
          .filter((file) => file.endsWith(EXTENSION))
          .map((file) => file.slice(0, -EXTENSION.length));
        return { ok: true, value: names.toSorted() };
      } catch (cause) {
        if (errorCode(cause) === "ENOENT") return { ok: true, value: [] };
        return failed(unreadable(directory, cause));
      }
    },
    read: async (name) => {
      const path = pathOf(name);
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch (cause) {
        if (errorCode(cause) === "ENOENT") return { ok: true, value: null };
        return failed(unreadable(path, cause));
      }
      const value = parsed(text, schema);
      if (value !== null) return { ok: true, value };
      const message = `${path} does not hold ${holds}. Ask the user to correct or remove it`;
      return failed(needsPerson(message));
    },
    write: async (name, value) => {
      const content = new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
      return writing(name, async () => replace(pathOf(name), content));
    },
    writable: async (name) => {
      const path = pathOf(name);
      const spare = temporaryPath();
      return writing(name, async () => {
        await replace(spare, ROOM_FOR_A_FILE);
        await unlink(spare);
        const held = await contentOf(path);
        if (held !== null) await replace(path, held);
      });
    },
    remove: async (name) => {
      const path = pathOf(name);
      try {
        await unlink(path);
        return { ok: true, value: true };
      } catch (cause) {
        if (errorCode(cause) === "ENOENT") return { ok: true, value: false };
        const message = `Could not remove ${path} ${because(cause)}. Ask the user to remove it`;
        return failed(needsPerson(message));
      }
    },
  };
}

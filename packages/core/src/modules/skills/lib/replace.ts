import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { renameWithRetry } from "../../workspace/workspace.ts";
import type { SkillFiles } from "./files.ts";
import { statOrNull } from "./files.ts";

const REMOVE_RETRIES = 5;

function besideTarget(target: string, suffix: string): string {
  return join(dirname(target), `.${basename(target)}.${randomUUID()}.${suffix}`);
}

async function remove(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
}

async function writeDirectory(dir: string, files: SkillFiles): Promise<void> {
  for (const [path, bytes] of files) {
    const file = join(dir, ...path.split("/"));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: "wx", flush: true });
  }
}

/**
 * Puts a directory holding `files` at `target`: it is written to a temporary path beside it and renamed into place,
 * any directory already there being moved aside first and moved back if the rename fails.
 */
export async function replaceDirectory(target: string, files: SkillFiles): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const temporary = besideTarget(target, "tmp");
  try {
    await writeDirectory(temporary, files);
    const existing = await statOrNull(target);
    if (existing === null) {
      await renameWithRetry(temporary, target);
      return;
    }
    const aside = besideTarget(target, "old");
    await renameWithRetry(target, aside);
    try {
      await renameWithRetry(temporary, target);
    } catch (error) {
      await renameWithRetry(aside, target);
      throw error;
    }
    await remove(aside);
  } finally {
    await remove(temporary);
  }
}

/** Removes the directory at `target`, moving it aside first so that no half-removed copy stays at its path. */
export async function removeDirectory(target: string): Promise<void> {
  const aside = besideTarget(target, "old");
  await renameWithRetry(target, aside);
  await remove(aside);
}

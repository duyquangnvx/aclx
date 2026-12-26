import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onTestFinished } from "vitest";

const REMOVE_RETRIES = 5;

export async function tempDir(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "aclx-auth-"));
  onTestFinished(async () => {
    await rm(directory, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
  });
  return directory;
}

/** The files that hold something. */
export async function filesIn(directory: string): Promise<readonly string[]> {
  const paths = await readdir(directory, { recursive: true });
  const files: string[] = [];
  for (const path of paths.map((name) => join(directory, name))) {
    const found = await stat(path);
    if (found.isFile() && found.size > 0) files.push(path);
  }
  return files;
}

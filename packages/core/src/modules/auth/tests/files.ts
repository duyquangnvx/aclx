import { mkdtemp, readdir, rm } from "node:fs/promises";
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

export async function filesIn(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => join(parentPath, name));
}

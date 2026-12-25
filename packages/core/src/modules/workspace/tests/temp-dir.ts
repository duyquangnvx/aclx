import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach } from "vitest";

const REMOVE_RETRIES = 5;
const made: string[] = [];

afterEach(async () => {
  const options = { recursive: true, force: true, maxRetries: REMOVE_RETRIES };
  await Promise.all(made.splice(0).map(async (dir) => rm(dir, options)));
});

export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "aclx-workspace-"));
  made.push(dir);
  return dir;
}

import { execFile } from "node:child_process";
import { chmod, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { platform, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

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

const run = promisify(execFile);
const EVERYONE = "*S-1-1-0";

async function denyRemoval(file: string): Promise<() => Promise<void>> {
  const directory = dirname(file);
  if (platform() !== "win32") {
    await chmod(directory, 0o500);
    return async () => chmod(directory, 0o700);
  }
  await run("icacls", [directory, "/deny", `${EVERYONE}:(DC)`]);
  await run("icacls", [file, "/deny", `${EVERYONE}:(DE)`]);
  return async () => {
    await run("icacls", [directory, "/remove:d", EVERYONE]);
    await run("icacls", [file, "/remove:d", EVERYONE]);
  };
}

/** Lets a file be read and not be removed, until the function it gives is called. Only the first call does something, since the file may be gone after it. */
export async function unremovable(file: string): Promise<() => Promise<void>> {
  const allow = await denyRemoval(file);
  let allowed: Promise<void> | undefined;
  return async () => (allowed ??= allow());
}

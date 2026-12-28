import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onTestFinished } from "vitest";

/** Writes a file that is there until the test ends, and returns its path. */
export async function temporaryFile(content: Uint8Array): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "aclx-upload-"));
  onTestFinished(() => rm(folder, { recursive: true, maxRetries: 5 }));
  const path = join(folder, "recording.mp3");
  await writeFile(path, content);
  return path;
}

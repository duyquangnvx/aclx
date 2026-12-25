import { createReadStream } from "node:fs";
import { appendFile, mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";

import { removed, type Temporary } from "../../workspace/workspace.ts";

const SPOOL_PREFIX = "aclx-spool-";
const SPOOL_FILE = "items.jsonl";

export interface Spool extends Temporary {
  append(bytes: Uint8Array): Promise<void>;
  chunks(): AsyncIterable<unknown>;
}

/** Creates a fresh directory under `root` for one file, which the first `append` creates; call `chunks` after the last one. */
export async function openSpool(root: string): Promise<Spool> {
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, SPOOL_PREFIX));
  const file = join(directory, SPOOL_FILE);
  return {
    append: async (bytes) => appendFile(file, bytes),
    chunks: () => createReadStream(file),
    removeTemporary: async () => ((await removed(directory, true)) ? "removed" : "left"),
  };
}

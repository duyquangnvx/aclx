import { createReadStream } from "node:fs";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const SPOOL_PREFIX = "aclx-spool-";
const SPOOL_FILE = "items.jsonl";
const REMOVE_RETRIES = 3;

export type Spool = {
  append(bytes: Uint8Array): Promise<void>;
  drain(write: (chunk: Uint8Array) => void): Promise<void>;
};

/** Runs `use` with a file in a fresh directory under `root`, and removes the directory when `use` settles, whether it returns or throws. */
export async function withSpool<T>(root: string, use: (spool: Spool) => Promise<T>): Promise<T> {
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, SPOOL_PREFIX));
  const file = join(directory, SPOOL_FILE);
  try {
    await writeFile(file, "");
    return await use({
      append: async (bytes) => appendFile(file, bytes),
      drain: async (write) => {
        for await (const chunk of createReadStream(file)) {
          if (!(chunk instanceof Uint8Array)) {
            throw new TypeError(`Expected bytes reading the spool ${file}`);
          }
          write(chunk);
        }
      },
    });
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
  }
}

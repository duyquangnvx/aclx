import { mkdtempSync, rmdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {
  path: z.string(),
  throws: z.boolean().default(false),
  adrift: z.boolean().default(false).describe("Delete the working directory first"),
  raw: z.boolean().default(false).describe("Read single keys from the terminal"),
};

function deleteTheWorkingDirectory(): void {
  const directory = mkdtempSync(join(tmpdir(), "aclx-adrift-"));
  process.chdir(directory);
  rmdirSync(directory);
}

export default defineCommand({
  input,
  description: "Read a path without signal, and say on stdout when the process exits",
  output: z.object({ bytes: z.int() }),
  execution: { effect: "read" },
  cli: { positional: ["path"] },
  run: async ({ input: { path, throws, adrift, raw } }) => {
    if (adrift) deleteTheWorkingDirectory();
    if (raw) process.stdin.setRawMode(true);
    process.once("exit", () => {
      process.stdout.write("left\n");
      if (throws) throw new Error("an exit listener failed");
    });
    return { bytes: (await readFile(path)).length };
  },
});

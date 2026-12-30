import process from "node:process";

import { z } from "zod";

import { defineCommand, t } from "../../../../../index.ts";

export const input = { file: t.file() };

export default defineCommand({
  input,
  description: "Say on stdout that it reads a file, then count its bytes, and warn when it cannot",
  output: z.object({ bytes: z.int() }),
  execution: { effect: "read" },
  cli: { positional: ["file"] },
  run: async ({ input: { file }, warn }) => {
    try {
      const read = file.bytes();
      process.stdout.write("reading\n");
      return { bytes: (await read).length };
    } catch (error) {
      warn("The file was not read to its end");
      throw error;
    }
  },
});

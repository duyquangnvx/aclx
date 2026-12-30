import { once } from "node:events";
import process from "node:process";

import { z } from "zod";

import { defineCommand, t } from "../../../../../index.ts";

export const input = { file: t.file() };

export default defineCommand({
  input,
  description:
    "Say on stdout that it reads a file, then count its bytes until the Run is cancelled",
  output: z.object({ bytes: z.int() }),
  execution: { effect: "read" },
  cli: { positional: ["file"] },
  run: async ({ input: { file }, signal }) => {
    const read = file.bytes();
    process.stdout.write("reading\n");
    await Promise.race([read, once(signal, "abort")]);
    signal.throwIfAborted();
    return { bytes: (await read).length };
  },
});

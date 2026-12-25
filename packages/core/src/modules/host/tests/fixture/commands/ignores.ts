import process from "node:process";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

const OUTPUT_LENGTH = 512 * 1024;
const KEEP_ALIVE_MS = 1000;

export const input = {};

export default defineCommand({
  input,
  description: "Write more than a pipe holds, then never end",
  output: z.null(),
  execution: { effect: "write", idempotency: "none" },
  run: async ({ warn }) => {
    warn("w".repeat(OUTPUT_LENGTH));
    process.stdout.write("s".repeat(OUTPUT_LENGTH));
    setInterval(() => {}, KEEP_ALIVE_MS);
    return new Promise<never>(() => {});
  },
});

import { once } from "node:events";
import process from "node:process";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

const KEEP_ALIVE_MS = 1000;

export const input = {};

export default defineCommand({
  input,
  description: "Say on stdout that it started, then wait until the Run is cancelled",
  output: z.null(),
  execution: { effect: "write", idempotency: "natural" },
  run: async ({ signal }) => {
    const alive = setInterval(() => {}, KEEP_ALIVE_MS);
    const cancelled = once(signal, "abort");
    process.stdout.write("started\n");
    await cancelled;
    clearInterval(alive);
    signal.throwIfAborted();
    return null;
  },
});

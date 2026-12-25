import { once } from "node:events";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "Wait until the Run is cancelled",
  output: z.null(),
  execution: { effect: "read" },
  run: async ({ signal }) => {
    await once(signal, "abort");
    signal.throwIfAborted();
    return null;
  },
});

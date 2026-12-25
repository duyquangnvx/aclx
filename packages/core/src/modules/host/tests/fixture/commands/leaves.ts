import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

const KEEP_ALIVE_MS = 1000;

export const input = {};

export default defineCommand({
  input,
  description: "Return, and leave a timer that keeps the process alive",
  output: z.null(),
  execution: { effect: "read" },
  run: () => {
    setInterval(() => {}, KEEP_ALIVE_MS);
    return null;
  },
});

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "Say hello",
  output: z.object({ message: z.string() }),
  execution: { effect: "read" },
  run: async () => ({ message: "hello" }),
});

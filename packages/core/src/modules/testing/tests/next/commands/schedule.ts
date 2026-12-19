import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = { at: z.date() };

export default defineCommand({
  input,
  description: "Take a value that has no JSON form",
  output: z.object({}),
  execution: { effect: "read" },
  run: () => ({}),
});

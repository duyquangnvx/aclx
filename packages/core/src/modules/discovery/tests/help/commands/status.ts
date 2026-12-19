import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "Show the status",
  output: z.string(),
  execution: { effect: "read" },
  run: () => "fine",
});

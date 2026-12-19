import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = { detail: z.boolean().optional() };

export default defineCommand({
  description: "Report a status with no required input",
  input,
  output: z.object({ status: z.string() }),
  execution: { effect: "read" },
  run: () => ({ status: "fine" }),
});

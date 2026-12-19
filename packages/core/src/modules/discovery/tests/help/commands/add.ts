import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = { name: z.string(), issues: z.array(z.string()) };

export default defineCommand({
  description: "Add a label",
  input,
  output: z.null(),
  execution: { effect: "write", idempotency: "none" },
  cli: { positional: ["name", "issues"] },
  run: () => null,
});

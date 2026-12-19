import { z } from "zod";

import { defineCommand, fail, next } from "../../../../../index.ts";

export const input = { id: z.string().min(3), note: z.string().nullable().optional() };

export default defineCommand({
  input,
  description: "Reopen an issue",
  output: z.object({ id: z.string() }),
  execution: { effect: "write", idempotency: "natural" },
  errors: ["CONFLICT"],
  cli: { positional: ["id"] },
  run: ({ input: { id } }) =>
    id === "open" ? fail("CONFLICT", { command: next("reopen", { id: "other" }) }) : { id },
});

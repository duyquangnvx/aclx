import { defineCommand, fail, next } from "@aclx/core";
import { z } from "zod";

export const input = { id: z.string() };

export default defineCommand({
  input,
  description: "Reopen an issue",
  output: z.object({ id: z.string() }),
  execution: { effect: "write", idempotency: "natural" },
  errors: ["CONFLICT"],
  run: ({ input: { id } }) =>
    id === "open" ? fail("CONFLICT", { command: next("close", { id }) }) : { id },
});

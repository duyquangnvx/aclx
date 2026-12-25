import { defineCommand, fail, next, pending } from "@aclx/core";
import { z } from "zod";

export const input = { id: z.string(), reason: z.enum(["done", "dup"]).optional() };

export default defineCommand({
  input,
  description: "Close an issue",
  output: z.object({ id: z.string(), closed: z.boolean() }),
  execution: { effect: "write", idempotency: "natural" },
  errors: ["NOT_FOUND", "CONFLICT"],
  planOutput: z.object({ closes: z.string() }),
  plan: ({ input: { id } }) => {
    if (id === "closed") return fail("CONFLICT", { command: next("issue reopen", { id }) });
    if (id === "dup") return fail("CONFLICT", { command: next("close", { id, reason: "dup" }) });
    if (id === "") return fail("NOT_FOUND", { command: next("status") });
    return { closes: id };
  },
  run: ({ input: { id } }) => {
    if (id === "closed") return fail("CONFLICT", { command: next("issue reopen", { id }) });
    if (id === "dup") return fail("CONFLICT", { command: next("close", { id, reason: "dup" }) });
    if (id === "") return fail("NOT_FOUND", { command: next("status") });
    if (id === "slow") return pending({ id, closed: false }, next("close", { id }));
    if (id === "queued") return pending({ id, closed: false }, next("issue reopen", { id }));
    return { id, closed: true };
  },
});

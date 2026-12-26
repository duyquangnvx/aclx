import { defineCommand, fail, next } from "@aclx/core";
import { z } from "zod";

export const input = { id: z.string() };

export default defineCommand({
  description: "Close an issue",
  input,
  output: z.object({ closed: z.boolean() }),
  execution: { effect: "write", idempotency: "natural" },
  errors: ["NOT_FOUND"],
  run: async ({ input: { id }, deps: { api } }) =>
    (await api.close(id))
      ? { closed: true }
      : fail("NOT_FOUND", { command: next("find", { text: id }) }),
});

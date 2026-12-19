import { defineCommand } from "@aclx/core";
import { z } from "zod";

export const input = { id: z.string() };

export default defineCommand({
  description: "Close an issue",
  input,
  output: z.object({ closed: z.boolean() }),
  execution: { effect: "write", idempotency: "natural" },
  errors: ["NOT_FOUND"],
  run: async ({ input: { id }, deps }) => ({ closed: await deps.api.close(id) }),
});

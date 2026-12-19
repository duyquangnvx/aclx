import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {
  id: z.string().describe("The issue to close"),
  reason: z.enum(["done", "duplicate"]).default("done").describe("Why it is closed"),
  count: z.number().int().min(1).max(10).optional(),
  force: z.boolean().optional(),
  labels: z.array(z.string()).optional(),
  note: z.string().optional(),
  meta: z.object({ source: z.string() }).optional(),
};

export default defineCommand({
  description: "Close an issue",
  input,
  output: z.object({
    id: z.string(),
    closed: z.boolean(),
    by: z.object({ name: z.string(), email: z.email().nullable() }),
    tags: z.array(z.string()),
  }),
  execution: {
    effect: "write",
    idempotency: "natural",
    confirm: (parsed) => parsed.force === true,
  },
  errors: ["NOT_FOUND", "CONFLICT"],
  cli: { positional: ["id"], alias: { reason: "r" }, file: ["note"] },
  plan: ({ input: parsed }) => ({ closes: parsed.id }),
  planOutput: z.object({ closes: z.string() }),
  run: ({ input: parsed }) => ({
    id: parsed.id,
    closed: true,
    by: { name: "me", email: null },
    tags: [],
  }),
});

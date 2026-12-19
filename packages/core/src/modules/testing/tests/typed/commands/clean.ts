import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = { older: z.number() };

export default defineCommand({
  description: "Remove files older than a number of days",
  input,
  output: z.object({ removed: z.array(z.string()) }),
  execution: { effect: "destructive", idempotency: "natural" },
  planOutput: z.object({ remove: z.array(z.string()) }),
  plan: ({ input: { older } }) => ({ remove: [`older-than-${older}`] }),
  run: ({ plan }) => ({ removed: plan.remove }),
});

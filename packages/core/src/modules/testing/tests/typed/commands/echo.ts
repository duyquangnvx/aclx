import { z } from "zod";

import { defineCommand, fail } from "../../../../../index.ts";

export const input = {
  title: z.string(),
  rest: z.array(z.string()).optional(),
  count: z.number().optional(),
  draft: z.boolean().optional(),
  labels: z.array(z.string()).optional(),
  owner: z.object({ name: z.string() }).optional(),
  note: z.string().nullable().optional(),
  body: z.string().optional(),
};

export default defineCommand({
  description: "Return the input it receives",
  input,
  output: z.object(input),
  execution: { effect: "read" },
  errors: ["NOT_FOUND"],
  cli: { positional: ["title", "rest"], file: ["body"] },
  run: ({ input: received }) => (received.title === "missing" ? fail("NOT_FOUND") : received),
});

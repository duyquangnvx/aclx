import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  description: "Pay once per Idempotency key",
  input,
  output: z.object({ key: z.string().nullable() }),
  execution: { effect: "write", idempotency: "keyed" },
  run: ({ idempotencyKey }) => ({ key: idempotencyKey ?? null }),
});

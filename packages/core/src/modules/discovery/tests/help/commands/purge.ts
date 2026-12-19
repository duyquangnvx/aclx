import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export default defineCommand({
  description: "Delete every closed issue",
  output: z.object({ deleted: z.number() }),
  execution: { effect: "destructive", idempotency: "keyed" },
  run: () => ({ deleted: 0 }),
});

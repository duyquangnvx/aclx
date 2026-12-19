import { z } from "zod";

import { defineCommand } from "../../../../index.ts";

export default defineCommand({
  description: "Return a value that breaks its own output schema",
  output: z.object({ count: z.number().int() }),
  execution: { effect: "read" },
  run: () => ({ count: 1.5 }),
});

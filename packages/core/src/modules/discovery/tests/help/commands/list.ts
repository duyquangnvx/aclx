import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export default defineCommand({
  description: "List issues",
  output: z.array(z.object({ id: z.string() })),
  execution: { effect: "read" },
  run: () => [],
});

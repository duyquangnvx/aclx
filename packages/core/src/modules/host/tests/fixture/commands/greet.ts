import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export default defineCommand({
  description: "Say hello",
  output: z.object({ message: z.string() }),
  execution: { effect: "read" },
  run: async () => ({ message: "hello" }),
});

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export default defineCommand({
  description: "Show the status",
  output: z.string(),
  execution: { effect: "read" },
  run: () => "fine",
});

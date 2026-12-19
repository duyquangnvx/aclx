import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export default defineCommand({
  description: "Return a value JSON Schema cannot describe",
  output: z.object({ at: z.custom<string>((value) => typeof value === "string") }),
  execution: { effect: "read" },
  run: () => ({ at: "now" }),
});

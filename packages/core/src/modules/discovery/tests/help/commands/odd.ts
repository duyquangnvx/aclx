import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "Return a value JSON Schema cannot describe",
  output: z.object({ at: z.custom<string>((value) => typeof value === "string") }),
  execution: { effect: "read" },
  run: () => ({ at: "now" }),
});

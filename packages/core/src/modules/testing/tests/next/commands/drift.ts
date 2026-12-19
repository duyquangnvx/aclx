import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = { id: z.string() };

export default defineCommand({
  input: { id: z.string() },
  description: "Pass a different input object than the one it exports",
  output: z.object({}),
  execution: { effect: "read" },
  run: () => ({}),
});

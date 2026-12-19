import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = { title: z.string() };

export default defineCommand({
  description: "Echo a title",
  input,
  output: z.object({ title: z.string() }),
  execution: { effect: "read" },
  cli: { positional: ["title"] },
  run: ({ input: { title } }) => ({ title }),
});

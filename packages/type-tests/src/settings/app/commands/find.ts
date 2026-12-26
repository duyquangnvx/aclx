import { defineCommand } from "@aclx/core";
import { z } from "zod";

export const input = { text: z.string() };

export default defineCommand({
  description: "Find an issue",
  input,
  output: z.object({ id: z.string() }),
  execution: { effect: "read" },
  run: ({ input: { text } }) => ({ id: text }),
});

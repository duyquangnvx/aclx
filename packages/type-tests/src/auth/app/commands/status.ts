import { defineCommand } from "@aclx/core";
import { z } from "zod";

export const input = {};

export default defineCommand({
  description: "Say whether the tracker answers",
  input,
  output: z.object({ up: z.boolean() }),
  execution: { effect: "read" },
  auth: false,
  run: ({ deps: { api } }) => ({ up: typeof api.close === "function" }),
});

import { defineCommand } from "@aclx/core";
import { z } from "zod";
const fields = { project: z.string().min(1) };
export const execution = { effect: "read" } as const;
export { fields as input };
export default defineCommand({
  description: "List issue keys in this project",
  input: fields,
  execution,
  output: z.array(z.string()),
  run: ({ input, deps, signal }) => deps.list(input.project, signal),
});

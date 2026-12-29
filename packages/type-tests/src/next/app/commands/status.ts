import { defineCommand } from "@aclx/core";
import { z } from "zod";

export const input = { detailed: z.boolean().optional() };

export default defineCommand({
  input,
  description: "Report the tracker's status",
  output: z.object({ status: z.string() }),
  execution: { effect: "read" },
  run: () => ({ status: "fine" }),
});

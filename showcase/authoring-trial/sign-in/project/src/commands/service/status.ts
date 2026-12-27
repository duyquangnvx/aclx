import { defineCommand } from "@aclx/core";
import { z } from "zod";

import { failure, SERVICE_ERRORS } from "../../failure.js";

export const input = {};

export default defineCommand({
  description: "Say whether the podcast service answers",
  input,
  output: z.object({ status: z.literal("ok") }),
  execution: { effect: "read" },
  errors: [...SERVICE_ERRORS],
  run: async ({ deps: { service } }) => {
    const answer = await service.status();
    return answer.ok ? answer.value : failure(answer);
  },
});

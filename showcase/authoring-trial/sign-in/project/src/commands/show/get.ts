import { defineCommand } from "@aclx/core";
import { z } from "zod";

import { failure, SERVICE_ERRORS } from "../../failure.js";
import { showSchema } from "../../service.js";

export const input = {
  id: z.string().min(1).describe("The Show's ID"),
};

export default defineCommand({
  description: "Look up one Show",
  input,
  output: showSchema,
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: [...SERVICE_ERRORS],
  run: async ({ input: { id }, deps: { service } }) => {
    const answer = await service.show(id);
    return answer.ok ? answer.value : failure(answer);
  },
});

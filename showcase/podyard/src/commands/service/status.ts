import { defineCommand } from "@aclx/core";
import { z } from "zod";

import { jsonReply } from "../../modules/service-client/json.ts";
import { SERVICE_ERRORS, serviceFailure } from "../service-failure.ts";

const statusSchema = z.object({
  status: z.literal("ok").describe("The service answers and can take requests"),
});

export const input = {};

export default defineCommand({
  description: "Say whether the Podcast service answers; needs no token",
  input,
  output: statusSchema,
  execution: { effect: "read" },
  auth: false,
  errors: [...SERVICE_ERRORS],
  run: async ({ deps: { service } }) => {
    const answered = await service.read({
      path: ["status"],
      anonymous: true,
      reply: jsonReply(statusSchema),
    });
    return answered.ok ? answered.value : serviceFailure(answered);
  },
});

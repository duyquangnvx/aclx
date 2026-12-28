import { defineCommand } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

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
  errors: [...HTTP_ERRORS],
  run: async ({ deps: { service } }) => {
    const answered = await service.read({
      path: ["status"],
      token: false,
      reply: statusSchema,
    });
    return answered.ok ? answered.value : httpFail(answered);
  },
});

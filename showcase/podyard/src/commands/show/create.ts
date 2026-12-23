import { defineCommand, next } from "@aclx/core";
import { z } from "zod";

import { jsonBody, jsonReply } from "../../modules/service-client/json.ts";
import { SERVICE_ERRORS, serviceFailure } from "../service-failure.ts";
import { showSchema } from "./show.ts";

export const input = {
  title: z.string().min(1).describe("The name of the Show; other Shows may have the same one"),
  description: z.string().describe("What the Show is about"),
};

export default defineCommand({
  description: "Create a Show for Episodes to be published to",
  input,
  output: showSchema,
  execution: { effect: "write", idempotency: "none" },
  cli: { file: ["description"] },
  examples: [
    {
      description: "Create a Show with a short description",
      input: { title: "Tide Tables", description: "Life by the sea" },
    },
  ],
  errors: [...SERVICE_ERRORS],
  run: async ({ input: { title, description }, deps }) => {
    const created = await deps.service.write({
      method: "POST",
      path: ["shows"],
      body: jsonBody({ title, description }),
      reply: jsonReply(showSchema),
    });
    if (!created.ok) {
      return serviceFailure(created, { check: next("show get", { show: title }) });
    }
    return created.value;
  },
});

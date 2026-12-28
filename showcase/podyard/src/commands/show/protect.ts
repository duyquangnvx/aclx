import { defineCommand } from "@aclx/core";
import { HTTP_ERRORS } from "@aclx/core/http";
import { z } from "zod";

import { jsonBody, jsonReply } from "../../modules/service-client/json.ts";
import { resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import { resourceFailure } from "../service-failure.ts";
import { showSchema } from "./show.ts";

const SHORTEST_PASSWORD = 8;

export const input = {
  show: resourceIdSchema.describe("The Show's ID"),
  password: z
    .string()
    .min(SHORTEST_PASSWORD)
    .describe(
      `What a listener has to give, at least ${SHORTEST_PASSWORD} characters; it replaces an earlier password`,
    ),
};

export default defineCommand({
  description: "Give a Show a listener password, which nobody can read back",
  input,
  output: showSchema,
  execution: { effect: "write", idempotency: "natural" },
  cli: { positional: ["show"], secret: ["password"] },
  examples: [
    {
      description: "Protect a Show with the password in a file",
      input: { show: "show_5f0c2b9e7a41d368", password: "high water at noon" },
    },
  ],
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED"],
  run: async ({ input: { show, password }, deps: { writer } }) => {
    const protectedShow = await writer.write({
      method: "PUT",
      path: ["shows", show, "listener-password"],
      body: jsonBody({ password }),
      reply: jsonReply(showSchema),
      refusals: [403, 404],
    });
    return protectedShow.ok ? protectedShow.value : resourceFailure(protectedShow);
  },
});

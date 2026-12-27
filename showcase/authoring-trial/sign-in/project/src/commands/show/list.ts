import { collection, defineCommand, page } from "@aclx/core";

import { failure, SERVICE_ERRORS } from "../../failure.js";
import { showSchema } from "../../service.js";

export const input = {};

export default defineCommand({
  description: "List the account's Shows, oldest first",
  input,
  output: collection(showSchema, { pagination: { defaultLimit: 20, maxLimit: 100 } }),
  execution: { effect: "read" },
  errors: [...SERVICE_ERRORS],
  run: async ({ paging: { limit, cursor }, deps: { service } }) => {
    const answer = await service.shows({ limit, cursor });
    if (!answer.ok) return failure(answer);
    return page(answer.value.items, { nextCursor: answer.value.nextCursor });
  },
});

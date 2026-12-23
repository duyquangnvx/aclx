import { collection, defineCommand, page } from "@aclx/core";

import { pageReply } from "../../modules/service-client/json.ts";
import { SERVICE_ERRORS, serviceFailure } from "../service-failure.ts";
import { unknownCursor } from "../unknown-cursor.ts";
import { showSchema } from "./show.ts";

export const input = {};

export default defineCommand({
  description: "List the account's Shows, oldest first",
  input,
  output: collection(showSchema, { pagination: { defaultLimit: 20, maxLimit: 100 } }),
  execution: { effect: "read" },
  errors: [...SERVICE_ERRORS],
  run: async ({ paging: { limit, cursor }, deps: { service } }) => {
    const listed = await service.read({
      path: ["shows"],
      query: { limit: String(limit), ...(cursor === undefined ? {} : { cursor }) },
      reply: pageReply(showSchema),
      refusals: [400],
    });
    if (!listed.ok) {
      return listed.reason === "refused" ? unknownCursor() : serviceFailure(listed);
    }
    const { items, nextCursor } = listed.value;
    return page(items, { nextCursor });
  },
});

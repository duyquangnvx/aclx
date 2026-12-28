import { collection, defineCommand, page } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";

import { pageOf } from "../page.ts";
import { unknownCursor } from "../unknown-cursor.ts";
import { showSchema } from "./show.ts";

export const input = {};

export default defineCommand({
  description: "List the account's Shows, oldest first",
  input,
  output: collection(showSchema, { pagination: { defaultLimit: 20, maxLimit: 100 } }),
  execution: { effect: "read" },
  errors: [...HTTP_ERRORS],
  run: async ({ paging: { limit, cursor }, deps: { service } }) => {
    const listed = await service.read({
      path: ["shows"],
      query: { limit, cursor },
      reply: pageOf(showSchema),
      refusals: [400],
    });
    if (!listed.ok) {
      return listed.reason === "refused" ? unknownCursor() : httpFail(listed);
    }
    const { items, nextCursor } = listed.value;
    return page(items, { nextCursor });
  },
});

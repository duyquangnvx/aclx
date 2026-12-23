import { collection, defineCommand, fail, page } from "@aclx/core";

import { pageReply } from "../../modules/service-client/json.ts";
import { resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import { SERVICE_ERRORS, serviceFailure } from "../service-failure.ts";
import { episodeSchema } from "./episode.ts";

export const input = {
  show: resourceIdSchema.optional().describe("Keeps the Episodes of the Show with this ID"),
  status: episodeSchema.shape.status
    .optional()
    .describe("Keeps the drafts, which are in no Show yet, or the published Episodes"),
};

export default defineCommand({
  description: "List the account's Episodes, oldest first",
  input,
  output: collection(episodeSchema, {
    fields: {
      default: ["id", "title", "status", "showId", "hasCover", "audioStatus", "createdAt"],
    },
    pagination: { defaultLimit: 20, maxLimit: 100 },
  }),
  execution: { effect: "read" },
  examples: [{ description: "Find the Episodes left as drafts", input: { status: "draft" } }],
  errors: [...SERVICE_ERRORS, "NOT_FOUND", "PERMISSION_DENIED"],
  run: async ({ input: { show, status }, paging: { limit, cursor }, deps: { service } }) => {
    const listed = await service.read({
      path: ["episodes"],
      query: {
        limit: String(limit),
        ...(show === undefined ? {} : { showId: show }),
        ...(status === undefined ? {} : { status }),
        ...(cursor === undefined ? {} : { cursor }),
      },
      reply: pageReply(episodeSchema),
      refusals: [400, 403, 404],
    });
    if (!listed.ok) {
      if (listed.reason !== "refused" || listed.status !== 400) return serviceFailure(listed);
      return fail("INVALID_INPUT", {
        issues: [
          {
            flag: "cursor",
            message:
              "Expected the nextCursor of an earlier page of this list. Leave it out to start from the first page",
          },
        ],
      });
    }
    const { items, nextCursor } = listed.value;
    return page(items, { nextCursor });
  },
});

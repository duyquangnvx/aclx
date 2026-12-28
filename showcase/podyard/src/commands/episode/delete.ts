import { defineCommand } from "@aclx/core";
import { HTTP_ERRORS } from "@aclx/core/http";
import { z } from "zod";

import { resourceIdSchema } from "../resource-id.ts";
import { resourceFailure } from "../resource-failure.ts";
import { episodeSchema } from "./episode.ts";
import { deleteEpisode, getEpisode } from "./requests.ts";

export const input = {
  episode: resourceIdSchema.describe("The Episode's ID"),
};

export default defineCommand({
  description: "Delete an Episode for good, or succeed when it is already deleted",
  input,
  output: z.object({
    id: episodeSchema.shape.id,
    alreadyDeleted: z.boolean().describe("Whether it was deleted before this call"),
  }),
  planOutput: z.object({
    id: episodeSchema.shape.id,
    title: episodeSchema.shape.title.nullable().describe("null when it is already deleted"),
    alreadyDeleted: z.boolean().describe("Whether there is nothing left to delete"),
  }),
  execution: { effect: "destructive", idempotency: "natural" },
  cli: { positional: ["episode"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED"],
  plan: async ({ input: { episode }, deps: { service } }) => {
    const found = await getEpisode(service, episode);
    if (found.ok) return { id: episode, title: found.value.title, alreadyDeleted: false };
    if (found.reason === "refused" && found.refusal === 410) {
      return { id: episode, title: null, alreadyDeleted: true };
    }
    return resourceFailure(found);
  },
  run: async ({ input: { episode }, plan, deps: { service } }) => {
    if (plan.alreadyDeleted) return { id: episode, alreadyDeleted: true };
    const deleted = await deleteEpisode(service, episode);
    if (deleted.ok) return { id: episode, alreadyDeleted: false };
    if (deleted.reason === "refused" && deleted.refusal === 410) {
      return { id: episode, alreadyDeleted: true };
    }
    if (deleted.reason === "unavailable" && deleted.refusal === 410) {
      return { id: episode, alreadyDeleted: false };
    }
    return resourceFailure(deleted);
  },
});

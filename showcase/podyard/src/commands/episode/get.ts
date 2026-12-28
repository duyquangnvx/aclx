import { defineCommand } from "@aclx/core";
import { HTTP_ERRORS } from "@aclx/core/http";

import { resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import { lookupFailure } from "../lookup-failure.ts";
import { episodeSchema } from "./episode.ts";
import { getEpisode } from "./requests.ts";

export const input = {
  episode: resourceIdSchema.describe("The Episode's ID"),
};

export default defineCommand({
  description: "Read an Episode, with its status and whether its audio is still processing",
  input,
  output: episodeSchema,
  execution: { effect: "read" },
  cli: { positional: ["episode"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED"],
  run: async ({ input: { episode }, deps: { service } }) => {
    const found = await getEpisode(service, episode);
    return found.ok ? found.value : lookupFailure(found);
  },
});

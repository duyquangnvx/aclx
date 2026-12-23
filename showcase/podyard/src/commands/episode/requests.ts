import type { ImageSource } from "@aclx/core";

import { jsonBody, jsonReply } from "../../modules/service-client/json.ts";
import type { ResourceId } from "../../modules/service-client/resource-id.ts";
import type { Result, ServiceClient } from "../../modules/service-client/service-client.ts";
import { type Episode, episodeSchema } from "./episode.ts";

export type EpisodeChanges = {
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly showId?: string | undefined;
};

export async function getEpisode(
  service: ServiceClient,
  id: ResourceId,
): Promise<Result<Episode, "not_applied", 403 | 404 | 410>> {
  return service.read({
    path: ["episodes", id],
    reply: jsonReply(episodeSchema),
    refusals: [403, 404, 410],
  });
}

export async function setCover(
  service: ServiceClient,
  id: ResourceId,
  cover: ImageSource<"image/png" | "image/jpeg">,
): Promise<Result<Episode, "unknown", 403 | 404 | 410>> {
  return service.write({
    method: "PUT",
    path: ["episodes", id, "cover"],
    body: { type: cover.mimeType, content: await cover.bytes() },
    reply: jsonReply(episodeSchema),
    refusals: [403, 404, 410],
  });
}

/** Changes the fields that `changes` holds, all of them or none. A `showId` publishes a draft. */
export async function changeEpisode(
  service: ServiceClient,
  id: ResourceId,
  changes: EpisodeChanges,
): Promise<Result<Episode, "unknown", 403 | 404 | 409 | 410>> {
  return service.write({
    method: "PATCH",
    path: ["episodes", id],
    body: jsonBody(changes),
    reply: jsonReply(episodeSchema),
    refusals: [403, 404, 409, 410],
  });
}

export async function deleteEpisode(
  service: ServiceClient,
  id: ResourceId,
): Promise<Result<Episode, "unknown", 403 | 404 | 410>> {
  return service.write({
    method: "DELETE",
    path: ["episodes", id],
    reply: jsonReply(episodeSchema),
    refusals: [403, 404, 410],
  });
}

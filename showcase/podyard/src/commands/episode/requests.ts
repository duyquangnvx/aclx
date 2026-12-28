import type { HttpClient, HttpResult } from "@aclx/core/http";

import type { ResourceId } from "../resource-id.ts";
import { type Episode, episodeSchema } from "./episode.ts";

export type EpisodeChanges = {
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly showId?: string | undefined;
};

export async function getEpisode(
  service: HttpClient,
  id: ResourceId,
): Promise<HttpResult<Episode, 403 | 404 | 410>> {
  return service.read({
    path: ["episodes", id],
    reply: episodeSchema,
    refusals: [403, 404, 410],
  });
}

export async function setCover(
  service: HttpClient,
  id: ResourceId,
  cover: Blob,
): Promise<HttpResult<Episode, 403 | 404 | 410, "unknown">> {
  return service.write({
    method: "PUT",
    path: ["episodes", id, "cover"],
    body: cover,
    reply: episodeSchema,
    refusals: [403, 404, 410],
  });
}

/** Changes the fields that `changes` holds, all of them or none. A `showId` publishes a draft. */
export async function changeEpisode(
  service: HttpClient,
  id: ResourceId,
  changes: EpisodeChanges,
): Promise<HttpResult<Episode, 403 | 404 | 409 | 410, "unknown">> {
  return service.write({
    method: "PATCH",
    path: ["episodes", id],
    body: changes,
    idempotent: true,
    reply: episodeSchema,
    refusals: [403, 404, 409, 410],
  });
}

export async function deleteEpisode(
  service: HttpClient,
  id: ResourceId,
): Promise<HttpResult<Episode, 403 | 404 | 410, "unknown">> {
  return service.write({
    method: "DELETE",
    path: ["episodes", id],
    reply: episodeSchema,
    refusals: [403, 404, 410],
  });
}

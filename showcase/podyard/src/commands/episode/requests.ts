import type { HttpClient, HttpResult } from "@aclx/core/http";

import { jsonBody, jsonReply } from "../../modules/service-client/json.ts";
import type { ResourceId } from "../../modules/service-client/resource-id.ts";
import type {
  RequestBody,
  Result,
  ServiceWriter,
} from "../../modules/service-client/service-client.ts";
import { type Episode, episodeSchema } from "./episode.ts";

export type EpisodeChanges = {
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly showId?: string | undefined;
};

export interface CoverImage extends RequestBody {
  readonly type: "image/png" | "image/jpeg";
}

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
  writer: ServiceWriter,
  id: ResourceId,
  cover: CoverImage,
): Promise<Result<Episode, "unknown", 403 | 404 | 410>> {
  return writer.write({
    method: "PUT",
    path: ["episodes", id, "cover"],
    body: cover,
    reply: jsonReply(episodeSchema),
    refusals: [403, 404, 410],
  });
}

/** Changes the fields that `changes` holds, all of them or none. A `showId` publishes a draft. */
export async function changeEpisode(
  writer: ServiceWriter,
  id: ResourceId,
  changes: EpisodeChanges,
): Promise<Result<Episode, "unknown", 403 | 404 | 409 | 410>> {
  return writer.write({
    method: "PATCH",
    path: ["episodes", id],
    body: jsonBody(changes),
    reply: jsonReply(episodeSchema),
    refusals: [403, 404, 409, 410],
  });
}

export async function deleteEpisode(
  writer: ServiceWriter,
  id: ResourceId,
): Promise<Result<Episode, "unknown", 403 | 404 | 410>> {
  return writer.write({
    method: "DELETE",
    path: ["episodes", id],
    reply: jsonReply(episodeSchema),
    refusals: [403, 404, 410],
  });
}

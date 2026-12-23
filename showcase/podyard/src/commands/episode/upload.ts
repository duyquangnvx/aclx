import { formBody } from "../../modules/service-client/form.ts";
import { jsonReply } from "../../modules/service-client/json.ts";
import type { Result, ServiceClient } from "../../modules/service-client/service-client.ts";
import { type Episode, episodeSchema } from "./episode.ts";

interface Recording {
  readonly title: string;
  readonly description: string;
  readonly audio: Blob;
}

/** Creates a Draft from a recording, in one write. */
export async function uploadEpisode(
  service: ServiceClient,
  { title, description, audio }: Recording,
): Promise<Result<Episode, "unknown">> {
  return service.write({
    method: "POST",
    path: ["episodes"],
    body: formBody({ episode: JSON.stringify({ title, description }), audio }),
    reply: jsonReply(episodeSchema),
  });
}

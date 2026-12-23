import { next, type Suggestion } from "@aclx/core";

import { formBody } from "../../modules/service-client/form.ts";
import { jsonReply } from "../../modules/service-client/json.ts";
import type {
  Failure,
  Result,
  ServiceClient,
} from "../../modules/service-client/service-client.ts";
import { ifNotThere } from "../service-failure.ts";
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

/**
 * How to find out whether an upload created its Draft when `failure` leaves it unknown: `draft` is what the message
 * calls the Draft, and `again` the repeat.
 */
export function lookForDraft(
  failure: Failure,
  { draft, again }: { readonly draft: string; readonly again: string },
): { readonly check: Suggestion; readonly advice: string } {
  return {
    check: next("episode list", { status: "draft" }),
    advice: [
      `Look for ${draft} among the account's Drafts, listed page by page with the newest last; createdAt tells it from an older one.`,
      ifNotThere(failure, again),
    ].join(" "),
  };
}

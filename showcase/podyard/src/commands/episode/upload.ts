import { next, type Suggestion } from "@aclx/core";
import type { HttpClient, HttpFailure, HttpResult } from "@aclx/core/http";

import { ifNotThere } from "../if-not-there.ts";
import { type Episode, episodeSchema } from "./episode.ts";

interface Recording {
  readonly title: string;
  readonly description: string;
  readonly audio: Blob;
}

/** Creates a Draft from a recording, in one write. */
export async function uploadEpisode(
  service: HttpClient,
  { title, description, audio }: Recording,
): Promise<HttpResult<Episode, never, "unknown">> {
  const form = new FormData();
  form.set("episode", JSON.stringify({ title, description }));
  form.set("audio", audio, "audio.mp3");
  return service.write({
    method: "POST",
    path: ["episodes"],
    body: form,
    reply: episodeSchema,
  });
}

/**
 * How to find out whether an upload created its Draft when `failure` leaves it unknown: `draft` is what the message
 * calls the Draft, and `again` the repeat.
 */
export function lookForDraft(
  failure: HttpFailure<never, "unknown">,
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

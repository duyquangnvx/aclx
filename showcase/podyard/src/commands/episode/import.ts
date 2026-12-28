import { defineCommand } from "@aclx/core";
import { HTTP_ERRORS } from "@aclx/core/http";
import { z } from "zod";

import type { Failure } from "../../modules/service-client/service-client.ts";
import { serviceFailure } from "../service-failure.ts";
import { mp3 } from "./audio.ts";
import { type Episode, episodeSchema } from "./episode.ts";
import { lookForDraft, uploadEpisode } from "./upload.ts";

export const input = {
  episodes: z
    .array(
      z.strictObject({
        title: z.string().min(1),
        description: z.string().describe("What the Episode is about; may be empty"),
        audio: mp3.describe("The path of an MP3 file"),
      }),
    )
    .min(1)
    .describe("The Episodes to create, in this order"),
};

type Recording = z.infer<typeof input.episodes>[number];

function inputPathOf(index: number): string {
  return `episodes.${index}`;
}

type Stopped = {
  readonly episodes: readonly Recording[];
  readonly created: readonly Episode[];
  readonly failed: Recording;
  readonly failure: Failure;
};

function stoppedAt({ episodes, created, failed, failure }: Stopped) {
  const name = inputPathOf(created.length);
  const ids = created.map(({ id }, index) => `${inputPathOf(index)} as ${id}`);
  const notTried = episodes.map((_, index) => inputPathOf(index)).slice(created.length + 1);
  const uncertain = failure.outcome === "unknown";
  const { check, advice } = uncertain
    ? lookForDraft(failure, { draft: name, again: "import it again" })
    : { check: undefined, advice: undefined };
  const message = [
    ids.length === 0 ? undefined : `Created: ${ids.join(", ")}.`,
    `${name} (${JSON.stringify(failed.title)}) ${uncertain ? "may or may not have been" : "was not"} created.`,
    notTried.length === 0 ? undefined : `Not tried: ${notTried.join(", ")}.`,
    advice,
    ids.length === 0 && !uncertain ? undefined : "Import again only what was not created.",
  ]
    .filter((sentence) => sentence !== undefined)
    .join(" ");
  return serviceFailure(failure, {
    check,
    progress: { message, outcome: created.length > 0 ? "partial" : undefined },
  });
}

export default defineCommand({
  description: "Create a Draft for each Episode of a list, and stop at the first failure",
  input,
  output: z.object({ episodes: z.array(episodeSchema).describe("The Drafts, in the given order") }),
  execution: { effect: "write", idempotency: "none" },
  examples: [
    {
      description: "Import two Episodes",
      input: {
        episodes: [
          { title: "Slack water", description: "Between the tides", audio: "slack-water.mp3" },
          { title: "The last ferry", description: "", audio: "ferry.mp3" },
        ],
      },
    },
  ],
  errors: [...HTTP_ERRORS],
  run: async ({ input: { episodes }, deps: { writer } }) => {
    const created: Episode[] = [];
    for (const recording of episodes) {
      const uploaded = await uploadEpisode(writer, recording);
      if (!uploaded.ok) {
        return stoppedAt({ episodes, created, failed: recording, failure: uploaded });
      }
      created.push(uploaded.value);
    }
    return { episodes: created };
  },
});

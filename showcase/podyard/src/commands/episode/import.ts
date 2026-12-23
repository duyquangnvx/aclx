import { defineCommand, next } from "@aclx/core";
import { z } from "zod";

import type { Failure } from "../../modules/service-client/service-client.ts";
import { SERVICE_ERRORS, serviceFailure } from "../service-failure.ts";
import { mp3 } from "./audio.ts";
import { type Episode, episodeSchema } from "./episode.ts";
import { uploadEpisode } from "./upload.ts";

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

function whatHappened({ episodes, created, failed, failure }: Stopped): string {
  const name = inputPathOf(created.length);
  const ids = created.map(({ id }, index) => `${inputPathOf(index)} as ${id}`);
  const notTried = episodes.map((_, index) => inputPathOf(index)).slice(created.length + 1);
  const uncertain = failure.outcome === "unknown";
  const state = uncertain ? "may or may not have been created" : "was not created";
  const sentences = [
    ...(ids.length === 0 ? [] : [`Created: ${ids.join(", ")}`]),
    `${name} (${JSON.stringify(failed.title)}) ${state}`,
    ...(notTried.length === 0 ? [] : [`Not tried: ${notTried.join(", ")}`]),
  ];
  if (uncertain) {
    const check = `Look for ${name} among the account's Drafts, listed page by page with the newest last`;
    const timedOut = failure.reason === "unavailable" && failure.cause === "timeout";
    const then = timedOut
      ? ". If it is not there, wait and look again, since a slow upload can still arrive. Then"
      : ", then";
    return `${[...sentences, check].join(". ")}${then} import again only what was not created.`;
  }
  const advice = ids.length === 0 ? [] : ["Import again only what was not created"];
  return `${[...sentences, ...advice].join(". ")}.`;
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
  errors: [...SERVICE_ERRORS],
  run: async ({ input: { episodes }, deps: { service } }) => {
    const created: Episode[] = [];
    for (const recording of episodes) {
      const uploaded = await uploadEpisode(service, recording);
      if (!uploaded.ok) {
        return serviceFailure(uploaded, {
          check:
            uploaded.outcome === "unknown" ? next("episode list", { status: "draft" }) : undefined,
          progress: {
            message: whatHappened({ episodes, created, failed: recording, failure: uploaded }),
            outcome: created.length > 0 ? "partial" : undefined,
          },
        });
      }
      created.push(uploaded.value);
    }
    return { episodes: created };
  },
});

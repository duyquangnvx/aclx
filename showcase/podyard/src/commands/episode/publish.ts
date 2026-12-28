import { defineCommand, fail, next, pending, t } from "@aclx/core";
import { HTTP_ERRORS } from "@aclx/core/http";
import { z } from "zod";

import { type ResourceId, resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import type { Failure } from "../../modules/service-client/service-client.ts";
import { lookupFailure } from "../lookup-failure.ts";
import { resourceFailure, serviceFailure } from "../service-failure.ts";
import { getShow } from "../show/requests.ts";
import { showSchema } from "../show/show.ts";
import { mp3 } from "./audio.ts";
import { episodeSchema } from "./episode.ts";
import { changeEpisode, setCover } from "./requests.ts";
import { lookForDraft, uploadEpisode } from "./upload.ts";

const RECOMMENDED_COVER_PIXELS = 1400;
const RECOMMENDED_COVER = `${RECOMMENDED_COVER_PIXELS} x ${RECOMMENDED_COVER_PIXELS}`;

const UPLOAD = "upload the audio";
const SET_COVER = "set the cover";
const ADD_TO_SHOW = "add the Episode to the Show";

const stepSchema = z.enum([UPLOAD, SET_COVER, ADD_TO_SHOW]);

type Step = z.infer<typeof stepSchema>;

function uploadFailure(failure: Failure, title: string, left: readonly Step[]) {
  if (failure.outcome === "not_applied") return serviceFailure(failure);
  const { check, advice } = lookForDraft(failure, { draft: "it", again: "publish again" });
  const message = [
    `The Draft ${JSON.stringify(title)} may or may not have been created, and no later step was tried.`,
    advice,
    `If it is there, finish it with episode update: ${left.join(", ")}.`,
  ].join(" ");
  return serviceFailure(failure, { check, progress: { message } });
}

function draftWithout(id: ResourceId, left: readonly Step[]): string {
  return `Created the Draft ${id}. Not known to be done: ${left.join(", ")}.`;
}

function stoppedAfterUpload(
  failure: Failure<"unknown", 403 | 404 | 410>,
  id: ResourceId,
  left: readonly Step[],
) {
  if (failure.reason === "refused" && failure.refusal === 410) {
    const message = `Created the Draft ${id}, but it is gone now, and publishing again creates no second Episode.`;
    return resourceFailure(failure, { progress: { message, outcome: "partial" } });
  }
  const advice =
    failure.reason === "refused"
      ? []
      : [
          "Look at the Episode and finish it with episode update, which may be repeated.",
          "Do not publish again, which would create another Episode.",
        ];
  return resourceFailure(failure, {
    check: next("episode get", { episode: id }),
    progress: { message: [draftWithout(id, left), ...advice].join(" "), outcome: "partial" },
  });
}

export const input = {
  audio: mp3.describe("The recording, an MP3 file"),
  title: z.string().min(1).describe("The Episode's title"),
  description: z.string().describe("What the Episode is about; may be empty"),
  cover: t
    .image({ format: ["png", "jpeg"] })
    .optional()
    .describe(`The cover, a PNG or JPEG file; ${RECOMMENDED_COVER} pixels or more is recommended`),
  show: resourceIdSchema.describe("The ID of the Show to publish the Episode to"),
};

export default defineCommand({
  description: "Upload a recording, set its cover and publish it to a Show as a new Episode",
  input,
  output: episodeSchema,
  planOutput: z.object({
    show: showSchema.pick({ id: true, title: true }),
    steps: z.array(stepSchema).describe("What it does, in this order"),
  }),
  execution: { effect: "write", idempotency: "none" },
  cli: { positional: ["audio"], file: ["description"] },
  examples: [
    {
      description: "Publish a recording with a cover",
      input: {
        audio: "ferry.mp3",
        title: "The last ferry",
        description: "One night at the harbour",
        cover: "cover.png",
        show: "show_5f0c2b9e7a41d368",
      },
    },
  ],
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED", "CONFLICT"],
  plan: async ({ input: { cover, show }, deps: { service }, warn }) => {
    const target = await getShow(service, show);
    if (!target.ok) return lookupFailure(target);
    if (cover !== undefined && Math.min(cover.width, cover.height) < RECOMMENDED_COVER_PIXELS) {
      warn(
        `The cover is ${cover.width} x ${cover.height} pixels, smaller than the recommended ${RECOMMENDED_COVER}`,
      );
    }
    const { id, title } = target.value;
    return {
      show: { id, title },
      steps: cover === undefined ? [UPLOAD, ADD_TO_SHOW] : [UPLOAD, SET_COVER, ADD_TO_SHOW],
    };
  },
  run: async ({ input: { title, description, audio, cover, show }, plan, deps: { writer } }) => {
    const image =
      cover === undefined ? undefined : { type: cover.mimeType, content: await cover.bytes() };
    const left = plan.steps.filter((step) => step !== UPLOAD);

    const uploaded = await uploadEpisode(writer, { title, description, audio });
    if (!uploaded.ok) return uploadFailure(uploaded, title, left);
    const { id } = uploaded.value;

    if (image !== undefined) {
      const covered = await setCover(writer, id, image);
      if (!covered.ok) return stoppedAfterUpload(covered, id, left);
    }
    const published = await changeEpisode(writer, id, { showId: show });
    if (published.ok) {
      const episode = published.value;
      return episode.audioStatus === "processing"
        ? pending(episode, next("episode get", { episode: id }))
        : episode;
    }
    if (published.reason === "refused" && published.refusal === 409) {
      return fail("CONFLICT", {
        message: `${draftWithout(id, [ADD_TO_SHOW])} ${published.message} An Episode cannot move to another Show`,
        outcome: "partial",
        command: next("episode get", { episode: id }),
      });
    }
    return stoppedAfterUpload(published, id, [ADD_TO_SHOW]);
  },
});

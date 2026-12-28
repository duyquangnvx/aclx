import { defineCommand, fail, t } from "@aclx/core";
import { HTTP_ERRORS, type HttpClient } from "@aclx/core/http";
import { z } from "zod";

import { type ResourceId, resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import type { ServiceWriter } from "../../modules/service-client/service-client.ts";
import { lookupFailure } from "../lookup-failure.ts";
import { resourceFailure } from "../service-failure.ts";
import { getShow } from "../show/requests.ts";
import { episodeSchema } from "./episode.ts";
import { changeEpisode, type EpisodeChanges, getEpisode, setCover } from "./requests.ts";

const listed = new Intl.ListFormat("en");

function nothingToChange() {
  return fail("INVALID_INPUT", {
    issues: [
      {
        path: ["title"],
        message:
          "Expected something to change: at least one of --title, --description, --cover and --show",
      },
    ],
  });
}

function inAnotherShow(detail: string, progress?: string) {
  const message = `${detail} An Episode cannot move to another Show`;
  return fail("CONFLICT", {
    message: progress === undefined ? message : `${progress} ${message}`,
    outcome: progress === undefined ? "not_applied" : "partial",
    strategy: "correct_input",
  });
}

async function refusalToAdd(service: HttpClient, episode: ResourceId, show: ResourceId) {
  const found = await getEpisode(service, episode);
  if (!found.ok) return lookupFailure(found);
  const { showId } = found.value;
  if (showId !== null && showId !== show) {
    return inAnotherShow(`The Episode ${episode} is already in the Show ${showId}.`);
  }
  const target = await getShow(service, show);
  return target.ok ? null : lookupFailure(target);
}

async function change(
  writer: ServiceWriter,
  episode: ResourceId,
  changes: EpisodeChanges,
  progress?: string,
) {
  const changed = await changeEpisode(writer, episode, changes);
  if (changed.ok) return changed.value;
  if (changed.reason === "refused" && changed.refusal === 409) {
    return inAnotherShow(changed.message, progress);
  }
  if (progress === undefined) return resourceFailure(changed);
  return resourceFailure(changed, { progress: { message: progress, outcome: "partial" } });
}

export const input = {
  episode: resourceIdSchema.describe("The Episode's ID"),
  title: z.string().min(1).optional().describe("The new title"),
  description: z.string().optional().describe("The new description"),
  cover: t
    .image({ format: ["png", "jpeg"] })
    .optional()
    .describe("The new cover, a PNG or JPEG file"),
  show: resourceIdSchema
    .optional()
    .describe("The ID of the Show to add the Episode to, which publishes a draft"),
};

export default defineCommand({
  description: "Change an Episode's title, description or cover, or add it to a Show",
  input,
  output: episodeSchema,
  execution: { effect: "write", idempotency: "natural" },
  cli: { positional: ["episode"], file: ["description"] },
  examples: [
    {
      description: "Finish a draft: set its cover and publish it to a Show",
      input: {
        episode: "episode_9c41d07be2f85a36",
        cover: "cover.png",
        show: "show_5f0c2b9e7a41d368",
      },
    },
  ],
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED", "CONFLICT"],
  run: async ({
    input: { episode, title, description, cover, show },
    deps: { service, writer },
  }) => {
    const changes = { title, description, showId: show };
    const others = Object.entries({ title, description, Show: show }).flatMap(([name, value]) =>
      value === undefined ? [] : [name],
    );
    if (cover === undefined) {
      return others.length === 0 ? nothingToChange() : change(writer, episode, changes);
    }

    if (show !== undefined) {
      const refusal = await refusalToAdd(service, episode, show);
      if (refusal !== null) return refusal;
    }
    const covered = await setCover(writer, episode, {
      type: cover.mimeType,
      content: await cover.bytes(),
    });
    if (!covered.ok) return resourceFailure(covered);
    if (others.length === 0) return covered.value;
    const progress = `The Episode ${episode} has its new cover, but the change of its ${listed.format(others)} is not known to be done.`;
    return change(writer, episode, changes, progress);
  },
});

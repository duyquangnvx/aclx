import { setTimeout as sleep } from "node:timers/promises";

import { content, defineCommand, fail, t } from "@aclx/core";
import { HTTP_ERRORS } from "@aclx/core/http";
import { z } from "zod";

import { resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import { lookupFailure } from "../lookup-failure.ts";
import type { Episode } from "./episode.ts";
import { getEpisode } from "./requests.ts";

const ASK_AGAIN_MS = 2000;
const LONGEST_TITLE = 50;
const WEBVTT_SIGNATURE = /^WEBVTT(?:[ \t\r\n]|$)/u;
const WORDS = /[\p{L}\p{M}\p{N}_]+/gu;

function textReply(body: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(body);
}

function webVttReply(body: Uint8Array): string {
  const text = textReply(body);
  if (!WEBVTT_SIGNATURE.test(text)) throw new Error("Expected the subtitles to be WebVTT");
  return text;
}

function subtitlesName({ id, title }: Episode): string {
  // oxlint-disable-next-line typescript/no-misused-spread -- File systems limit a name by its length in bytes, which a count of code points bounds and a count of graphemes does not.
  const start = [...title].slice(0, LONGEST_TITLE).join("");
  const words = `${start} ${id}`.match(WORDS) ?? [];
  return `${words.join("-")}.vtt`;
}

export const input = {
  episode: resourceIdSchema.describe("The Episode's ID"),
  subtitles: z
    .boolean()
    .optional()
    .describe("Return a WebVTT subtitle file, with the time of each line, instead of text"),
  wait: z
    .boolean()
    .optional()
    .describe(
      "Wait until the audio is ready, instead of failing while it is processing; --timeout limits the wait",
    ),
};

export default defineCommand({
  description: "Read the transcript of an Episode, as text or as a subtitle file",
  input,
  output: z.object({
    transcript: z
      .union([z.string(), t.file({ mimeType: "text/vtt" })])
      .describe("The text, or the subtitle file with --subtitles"),
  }),
  execution: { effect: "read" },
  cli: { positional: ["episode"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED", "CONFLICT"],
  run: async ({
    input: { episode, subtitles = false, wait = false },
    deps: { service },
    signal,
  }) => {
    for (;;) {
      const transcript = await service.read({
        path: ["episodes", episode, "transcript"],
        query: { format: subtitles ? "vtt" : "text" },
        reply: subtitles ? webVttReply : textReply,
        refusals: [403, 404, 409, 410],
      });
      if (transcript.ok) {
        if (!subtitles) return { transcript: transcript.value };
        const found = await getEpisode(service, episode);
        if (!found.ok) return lookupFailure(found);
        const file = new TextEncoder().encode(transcript.value);
        return { transcript: content.bytes(file, { name: subtitlesName(found.value) }) };
      }
      if (transcript.reason !== "refused" || transcript.refusal !== 409) {
        return lookupFailure(transcript);
      }
      if (!wait) {
        return fail("CONFLICT", {
          message: `The audio of the Episode ${episode} is still being processed, so it has no transcript yet. Repeat the command with --wait to wait for it, and with --timeout to limit the wait`,
          strategy: "retry",
        });
      }
      await sleep(ASK_AGAIN_MS, undefined, { signal });
    }
  },
});

import { content, defineCommand, fail, t } from "@aclx/core";
import { z } from "zod";

import { jsonReply } from "../../modules/service-client/json.ts";
import { SERVICE_ERRORS, serviceFailure } from "../service-failure.ts";
import { type Episode, episodeSchema } from "./episode.ts";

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
  episode: z.string().min(1).describe("The Episode's ID"),
  subtitles: z
    .boolean()
    .optional()
    .describe("Return a WebVTT subtitle file, with the time of each line, instead of text"),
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
  errors: [...SERVICE_ERRORS, "NOT_FOUND", "PERMISSION_DENIED", "CONFLICT"],
  run: async ({ input: { episode, subtitles = false }, deps: { service } }) => {
    const transcript = await service.read({
      path: ["episodes", episode, "transcript"],
      query: { format: subtitles ? "vtt" : "text" },
      reply: subtitles ? webVttReply : textReply,
      refusals: [403, 404, 409, 410],
    });
    if (!transcript.ok) {
      if (transcript.reason !== "refused" || transcript.status !== 409) {
        return serviceFailure(transcript);
      }
      return fail("CONFLICT", {
        message: `The audio of the Episode ${episode} is still being processed, so it has no transcript yet`,
        strategy: "retry",
      });
    }
    if (!subtitles) return { transcript: transcript.value };

    const found = await service.read({
      path: ["episodes", episode],
      reply: jsonReply(episodeSchema),
      refusals: [403, 404, 410],
    });
    if (!found.ok) return serviceFailure(found);
    const file = new TextEncoder().encode(transcript.value);
    return { transcript: content.bytes(file, { name: subtitlesName(found.value) }) };
  },
});

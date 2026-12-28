import { defineCommand, t } from "@aclx/core";
import { HTTP_ERRORS } from "@aclx/core/http";

import { isMp3 } from "../../modules/mp3/mp3.ts";
import { resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import { lookupFailure } from "../lookup-failure.ts";

function mp3Reply(body: Uint8Array): Uint8Array {
  if (!isMp3(body)) throw new Error("Expected the audio to be an MP3 file");
  return body;
}

export const input = {
  episode: resourceIdSchema.describe("The Episode's ID"),
};

export default defineCommand({
  description: "Download the audio of an Episode as an MP3 file",
  input,
  output: t.file({ mimeType: "audio/mpeg" }),
  execution: { effect: "read" },
  cli: { positional: ["episode"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED"],
  run: async ({ input: { episode }, deps: { service } }) => {
    const audio = await service.read({
      path: ["episodes", episode, "audio"],
      reply: mp3Reply,
      refusals: [403, 404, 410],
    });
    return audio.ok ? audio.value : lookupFailure(audio);
  },
});

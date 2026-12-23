import { defineGroup } from "@aclx/core";

export const episode = defineGroup({
  description: "Read the audio and the transcripts of Episodes, the recordings a Show is made of",
  commands: {
    download: async () => import("./download.ts"),
    transcript: async () => import("./transcript.ts"),
  },
});

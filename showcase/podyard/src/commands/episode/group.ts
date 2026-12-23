import { defineGroup } from "@aclx/core";

export const episode = defineGroup({
  description:
    "Import Episodes, the recordings a Show is made of, and read their audio and transcripts",
  commands: {
    download: async () => import("./download.ts"),
    import: async () => import("./import.ts"),
    transcript: async () => import("./transcript.ts"),
  },
});

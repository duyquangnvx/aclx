import { defineGroup } from "@aclx/core";

export const episode = defineGroup({
  description: "Import, find, read and change Episodes, the recordings a Show is made of",
  commands: {
    download: async () => import("./download.ts"),
    get: async () => import("./get.ts"),
    import: async () => import("./import.ts"),
    list: async () => import("./list.ts"),
    transcript: async () => import("./transcript.ts"),
    update: async () => import("./update.ts"),
  },
});

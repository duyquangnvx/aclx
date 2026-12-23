import { defineGroup } from "@aclx/core";

export const episode = defineGroup({
  description:
    "Publish, import, find, read, change and delete Episodes, the recordings a Show is made of",
  commands: {
    delete: async () => import("./delete.ts"),
    download: async () => import("./download.ts"),
    get: async () => import("./get.ts"),
    import: async () => import("./import.ts"),
    list: async () => import("./list.ts"),
    publish: async () => import("./publish.ts"),
    transcript: async () => import("./transcript.ts"),
    update: async () => import("./update.ts"),
  },
});

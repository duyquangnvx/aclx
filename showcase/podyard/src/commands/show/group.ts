import { defineGroup } from "@aclx/core";

export const show = defineGroup({
  description:
    "Create, find and protect Shows, the series that Episodes are published to, and announce to their followers",
  commands: {
    announce: async () => import("./announce.ts"),
    create: async () => import("./create.ts"),
    get: async () => import("./get.ts"),
    list: async () => import("./list.ts"),
    protect: async () => import("./protect.ts"),
  },
});

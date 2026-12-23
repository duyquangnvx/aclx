import { defineGroup } from "@aclx/core";

export const show = defineGroup({
  description:
    "Create and find Shows, the series that Episodes are published to, and announce to their followers",
  commands: {
    announce: async () => import("./announce.ts"),
    create: async () => import("./create.ts"),
    get: async () => import("./get.ts"),
    list: async () => import("./list.ts"),
  },
});

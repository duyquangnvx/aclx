import { defineGroup } from "@aclx/core";

export const episode = defineGroup({
  description: "Find and change Episodes, the recordings that Shows are made of",
  commands: {
    list: async () => import("./list.ts"),
    update: async () => import("./update.ts"),
  },
});

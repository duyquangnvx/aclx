import { defineGroup } from "@aclx/core";

export const show = defineGroup({
  description: "Create and look up Shows, the series that Episodes are published to",
  commands: {
    create: async () => import("./create.ts"),
    get: async () => import("./get.ts"),
  },
});

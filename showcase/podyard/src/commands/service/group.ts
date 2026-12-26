import { defineGroup } from "@aclx/core";

export const service = defineGroup({
  description: "Check the Podcast service",
  commands: { status: async () => import("./status.ts") },
});

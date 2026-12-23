import { defineGroup } from "@aclx/core";

export const episode = defineGroup({
  description: "Create Episodes, the recordings that Shows are made of",
  commands: {
    import: async () => import("./import.ts"),
  },
});

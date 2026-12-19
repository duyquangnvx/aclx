import { defineCli } from "../../../../index.ts";

export const issues = defineCli({
  name: "issues",
  commands: {
    suggest: async () => import("./commands/suggest.ts"),
    reopen: async () => import("./commands/reopen.ts"),
    broken: async () => import("./commands/broken.ts"),
    drift: async () => import("./commands/drift.ts"),
    schedule: async () => import("./commands/schedule.ts"),
  },
});

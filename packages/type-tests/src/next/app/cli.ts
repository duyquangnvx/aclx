import { defineCli, defineGroup } from "@aclx/core";

export const cli = defineCli({
  name: "tracker",
  commands: {
    close: async () => import("./commands/close.ts"),
    issue: defineGroup({
      description: "Work with issues",
      commands: { reopen: async () => import("./commands/reopen.ts") },
    }),
    status: async () => import("./commands/status.ts"),
  },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
  }
}

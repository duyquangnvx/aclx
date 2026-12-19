import { defineCli } from "@aclx/core";

export const cli = defineCli({
  name: "tracker",
  commands: {
    close: async () => import("./commands/close.ts"),
    reopen: async () => import("./commands/reopen.ts"),
    status: async () => import("./commands/status.ts"),
  },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
  }
}

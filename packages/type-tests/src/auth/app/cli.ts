import { defineCli } from "@aclx/core";

import type { AppDeps } from "./deps.ts";
import { settings } from "./settings.ts";

export const cli = defineCli({
  name: "tracker",
  settings,
  auth: { server: "url", methods: ["device", "token"], load: async () => import("./auth.ts") },
  commands: {
    close: async () => import("./commands/close.ts"),
    find: async () => import("./commands/find.ts"),
    status: async () => import("./commands/status.ts"),
  },
  deps: { load: async () => import("./deps.ts") },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}

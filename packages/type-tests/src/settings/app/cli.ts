import { defineCli } from "@aclx/core";

import type { AppDeps } from "./deps.ts";
import { settings } from "./settings.ts";

export const cli = defineCli({
  name: "tracker",
  settings,
  commands: {
    close: async () => import("./commands/close.ts"),
    find: async () => import("./commands/find.ts"),
  },
  deps: { load: async () => import("./deps.ts") },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}

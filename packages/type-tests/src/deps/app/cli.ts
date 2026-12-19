import { defineCli } from "@aclx/core";

import type { AppDeps } from "./deps.ts";

export const cli = defineCli({
  name: "tracker",
  commands: { close: async () => import("./commands/close.ts") },
  deps: { errors: ["AUTH_REQUIRED", "UNAVAILABLE"], load: async () => import("./deps.ts") },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}

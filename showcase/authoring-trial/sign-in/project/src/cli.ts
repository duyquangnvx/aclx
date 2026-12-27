import { defineCli, defineGroup } from "@aclx/core";

import type { AppDeps } from "./deps.js";

export const cli = defineCli({
  name: "airwave",
  commands: {
    service: defineGroup({
      description: "Ask about the podcast service itself",
      commands: { status: async () => import("./commands/service/status.js") },
    }),
    show: defineGroup({
      description: "Look after the account's Shows",
      commands: {
        get: async () => import("./commands/show/get.js"),
        list: async () => import("./commands/show/list.js"),
      },
    }),
  },
  deps: {
    errors: ["USER_ACTION_REQUIRED", "AUTH_REQUIRED"],
    load: async () => import("./deps.js"),
  },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}

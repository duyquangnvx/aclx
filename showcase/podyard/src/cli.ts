import { defineCli } from "@aclx/core";

import { episode } from "./commands/episode/group.ts";
import { service } from "./commands/service/group.ts";
import { show } from "./commands/show/group.ts";
import type { AppDeps } from "./deps.ts";
import { settings } from "./settings.ts";

export const cli = defineCli({
  name: "podyard",
  commands: { episode, service, show },
  settings,
  auth: {
    server: "url",
    methods: ["browser", "device", "token"],
    load: async () => import("./auth.ts"),
  },
  deps: { load: async () => import("./deps.ts") },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}

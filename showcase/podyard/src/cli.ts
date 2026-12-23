import { defineCli } from "@aclx/core";

import { episode } from "./commands/episode/group.ts";
import { show } from "./commands/show/group.ts";
import type { AppDeps } from "./deps.ts";
import { ENVIRONMENT } from "./environment.ts";

export const cli = defineCli({
  name: "podyard",
  commands: { episode, show },
  context: () => ({ environment: ENVIRONMENT }),
  deps: {
    errors: ["USER_ACTION_REQUIRED", "AUTH_REQUIRED"],
    load: async () => import("./deps.ts"),
  },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}

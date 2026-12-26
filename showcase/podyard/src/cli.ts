import { defineCli } from "@aclx/core";

import { episode } from "./commands/episode/group.ts";
import { show } from "./commands/show/group.ts";
import type { AppDeps } from "./deps.ts";
import { TOKEN_VARIABLE } from "./environment.ts";
import { settings } from "./settings.ts";

export const cli = defineCli({
  name: "podyard",
  commands: { episode, show },
  settings,
  context: () => ({ token: `The account's token is read from ${TOKEN_VARIABLE}. Required` }),
  deps: {
    errors: ["AUTH_REQUIRED"],
    load: async () => import("./deps.ts"),
  },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}

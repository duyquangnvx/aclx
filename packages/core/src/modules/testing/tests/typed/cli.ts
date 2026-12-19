import { defineCli } from "../../../../index.ts";
import type { issues } from "../next/cli.ts";

export const cli = defineCli({
  name: "typed",
  commands: {
    echo: async () => import("./commands/echo.ts"),
    status: async () => import("./commands/status.ts"),
  },
});

declare module "../../../../index.ts" {
  interface Register {
    cli: typeof cli | typeof issues;
  }
}

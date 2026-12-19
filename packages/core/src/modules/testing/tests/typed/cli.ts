import { defineCli } from "../../../../index.ts";
import type { issues } from "../next/cli.ts";

export const cli = defineCli({
  name: "typed",
  commands: {
    echo: async () => import("./commands/echo.ts"),
    status: async () => import("./commands/status.ts"),
    clean: async () => import("./commands/clean.ts"),
    pay: async () => import("./commands/pay.ts"),
    export: async () => import("./commands/export.ts"),
    events: async () => import("./commands/events.ts"),
  },
});

declare module "../../../../index.ts" {
  interface Register {
    cli: typeof cli | typeof issues;
  }
}

import { defineCli } from "../../../../index.ts";

export const cli = defineCli({
  name: "fixture",
  commands: {
    echo: async () => import("./commands/echo.ts"),
    greet: async () => import("./commands/greet.ts"),
    throws: async () => import("./commands/throws.ts"),
  },
});

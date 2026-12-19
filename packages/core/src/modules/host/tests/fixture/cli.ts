import { defineCli } from "../../../../index.ts";

export const cli = defineCli({
  name: "fixture",
  commands: {
    echo: async () => import("./commands/echo.ts"),
    greet: async () => import("./commands/greet.ts"),
    noisy: async () => import("./commands/noisy.ts"),
    throws: async () => import("./commands/throws.ts"),
  },
});

import { type Cli, defineCli } from "../../../../index.ts";

const commands = defineCli({
  name: "fixture",
  commands: {
    echo: async () => import("./commands/echo.ts"),
    greet: async () => import("./commands/greet.ts"),
    noisy: async () => import("./commands/noisy.ts"),
    throws: async () => import("./commands/throws.ts"),
    waits: async () => import("./commands/waits.ts"),
  },
});

export const cli: Cli = { ...commands, deps: { load: async () => import("./deps.ts") } };

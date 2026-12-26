import process from "node:process";

import { z } from "zod";

import { type Cli, defineCli } from "../../../../index.ts";

const commands = defineCli({
  name: "fixture",
  commands: {
    drops: async () => import("./commands/drops.ts"),
    echo: async () => import("./commands/echo.ts"),
    floods: async () => import("./commands/floods.ts"),
    follows: async () => import("./commands/follows.ts"),
    forgets: async () => import("./commands/forgets.ts"),
    greet: async () => import("./commands/greet.ts"),
    holds: async () => import("./commands/holds.ts"),
    ignores: async () => import("./commands/ignores.ts"),
    leaves: async () => import("./commands/leaves.ts"),
    lingers: async () => import("./commands/lingers.ts"),
    mishandles: async () => import("./commands/mishandles.ts"),
    noisy: async () => import("./commands/noisy.ts"),
    streams: async () => import("./commands/streams.ts"),
    tails: async () => import("./commands/tails.ts"),
    throws: async () => import("./commands/throws.ts"),
    waits: async () => import("./commands/waits.ts"),
    warns: async () => import("./commands/warns.ts"),
  },
});

const signingIn: Pick<Cli, "settings" | "auth"> = {
  settings: { url: z.url().default("https://pods.example") },
  auth: { server: "url", methods: ["token"], load: async () => ({ default: () => ({}) }) },
};

export const cli: Cli = {
  ...commands,
  ...(process.env["FIXTURE_AUTH"] === "is declared" ? signingIn : {}),
  deps: { load: async () => import("./deps.ts") },
};

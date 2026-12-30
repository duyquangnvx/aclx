import process from "node:process";

import { z } from "zod";

import { type AuthOptions, type Cli, defineCli, type SettingsOf } from "../../../../index.ts";

const commands = defineCli({
  name: "fixture",
  commands: {
    asks: async () => import("./commands/asks.ts"),
    authorizes: async () => import("./commands/authorizes.ts"),
    counts: async () => import("./commands/counts.ts"),
    drops: async () => import("./commands/drops.ts"),
    echo: async () => import("./commands/echo.ts"),
    fetches: async () => import("./commands/fetches.ts"),
    floods: async () => import("./commands/floods.ts"),
    follows: async () => import("./commands/follows.ts"),
    forgets: async () => import("./commands/forgets.ts"),
    gathers: async () => import("./commands/gathers.ts"),
    greet: async () => import("./commands/greet.ts"),
    hashes: async () => import("./commands/hashes.ts"),
    holds: async () => import("./commands/holds.ts"),
    ignores: async () => import("./commands/ignores.ts"),
    leaves: async () => import("./commands/leaves.ts"),
    lingers: async () => import("./commands/lingers.ts"),
    mishandles: async () => import("./commands/mishandles.ts"),
    noisy: async () => import("./commands/noisy.ts"),
    reads: async () => import("./commands/reads.ts"),
    refers: async () => import("./commands/refers.ts"),
    renews: async () => import("./commands/renews.ts"),
    stalls: async () => import("./commands/stalls.ts"),
    streams: async () => import("./commands/streams.ts"),
    tails: async () => import("./commands/tails.ts"),
    throws: async () => import("./commands/throws.ts"),
    uploads: async () => import("./commands/uploads.ts"),
    waits: async () => import("./commands/waits.ts"),
    warns: async () => import("./commands/warns.ts"),
  },
});

const settings = { url: z.url().default("https://pods.example") };

async function leavesAnError(token: string): Promise<never> {
  void Promise.reject(new Error(`the service refused ${token}`));
  throw new Error("nobody knows whose token it is");
}

function optionsOf({
  url,
}: SettingsOf<typeof settings>): AuthOptions<"browser" | "device" | "token"> {
  const options = { issuer: url, clientId: "fixture", scopes: [] };
  return process.env["FIXTURE_IDENTIFY"] === "leaves an error"
    ? { ...options, identify: leavesAnError }
    : options;
}

const signingIn: Pick<Cli, "settings" | "auth"> = {
  settings,
  auth: {
    server: "url",
    methods: process.env["FIXTURE_BROWSER"] === "is offered" ? ["browser"] : ["device", "token"],
    load: async () => ({ default: optionsOf }),
  },
};

export const cli: Cli = {
  ...commands,
  ...(process.env["FIXTURE_AUTH"] === "is declared" ? signingIn : {}),
  deps: { load: async () => import("./deps.ts") },
};

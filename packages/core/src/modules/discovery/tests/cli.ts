import { defineCli } from "../../../index.ts";

export const loaded: string[] = [];

export const cli = defineCli({
  name: "fixture",
  commands: {
    greet: async () => {
      loaded.push("greet");
      return import("./commands/greet.ts");
    },
  },
});

export const declared = defineCli({
  name: "declared",
  commands: cli.commands,
  docs: "./docs",
  changelog: "./HISTORY.md",
  context: () => ({ region: "eu", flags: [1, true, null] }),
});

export const disabled = defineCli({
  name: "disabled",
  commands: cli.commands,
  docs: false,
  changelog: false,
});

export const broken = defineCli({
  name: "broken",
  commands: cli.commands,
  context: () => {
    throw new Error("no config file");
  },
});

import { defineCli } from "../../../index.ts";

export const loaded: string[] = [];

export const cli = defineCli({
  name: "fixture",
  commands: {
    greet: async () => {
      loaded.push("greet");
      return import("./commands/greet.ts");
    },
    mistyped: async () => {
      loaded.push("mistyped");
      return import("./commands/mistyped.ts");
    },
    throws: async () => {
      loaded.push("throws");
      return import("./commands/throws.ts");
    },
  },
});

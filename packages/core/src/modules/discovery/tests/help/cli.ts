import { type Cli, defineCli, defineGroup } from "../../../../index.ts";

export const loaded: string[] = [];

export const cli = defineCli({
  name: "fixture",
  commands: {
    issue: defineGroup({
      description: "Work with issues",
      commands: {
        close: async () => {
          loaded.push("close");
          return import("./commands/close.ts");
        },
        list: async () => {
          loaded.push("list");
          return import("./commands/list.ts");
        },
        label: defineGroup({
          description: "Manage labels",
          commands: {
            add: async () => {
              loaded.push("add");
              return import("./commands/add.ts");
            },
          },
        }),
      },
    }),
    purge: async () => {
      loaded.push("purge");
      return import("./commands/purge.ts");
    },
    report: async () => {
      loaded.push("report");
      return import("./commands/report.ts");
    },
    status: async () => {
      loaded.push("status");
      return import("./commands/status.ts");
    },
  },
});

export const withDeps: Cli = {
  ...cli,
  deps: {
    errors: ["AUTH_REQUIRED"],
    load: async () => {
      loaded.push("deps");
      return Promise.reject(new Error("never loaded by discovery"));
    },
  },
};

export const broken = defineCli({
  name: "broken",
  commands: {
    fails: async () => {
      throw new Error("cannot load");
    },
    odd: async () => {
      loaded.push("odd");
      return import("./commands/odd.ts");
    },
  },
});

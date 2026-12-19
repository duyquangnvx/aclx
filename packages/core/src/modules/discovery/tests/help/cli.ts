import { type Cli, defineCli, defineGroup } from "../../../../index.ts";

export const loaded: string[] = [];

function tracked<M>(name: string, load: () => Promise<M>): () => Promise<M> {
  return async () => {
    loaded.push(name);
    return load();
  };
}

export const cli = defineCli({
  name: "fixture",
  commands: {
    issue: defineGroup({
      description: "Work with issues",
      commands: {
        close: tracked("close", async () => import("./commands/close.ts")),
        list: tracked("list", async () => import("./commands/list.ts")),
        label: defineGroup({
          description: "Manage labels",
          commands: { add: tracked("add", async () => import("./commands/add.ts")) },
        }),
      },
    }),
    purge: tracked("purge", async () => import("./commands/purge.ts")),
    report: tracked("report", async () => import("./commands/report.ts")),
    status: tracked("status", async () => import("./commands/status.ts")),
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
    odd: tracked("odd", async () => import("./commands/odd.ts")),
  },
});

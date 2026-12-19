import { defineCli, defineCommand } from "@aclx/core";
import { expect, test } from "tstyche";
import { z } from "zod";

test("a factory without Register['deps'] is an error naming the declare module block", () => {
  expect(
    defineCli({
      name: "x",
      commands: {},
      deps: { load: async () => ({ default: () => ({ api: 1 }) }) },
    }),
  ).type.toRaiseError(
    "A deps factory needs its type registered: declare module '@aclx/core' { interface Register { deps: AppDeps } }",
  );
});

test("without Register['deps'] a handler has no deps key", () => {
  defineCommand({
    description: "Peek",
    output: z.string(),
    execution: { effect: "read" },
    run: (args) => {
      expect(args).type.not.toHaveProperty("deps");
      return "";
    },
  });
});

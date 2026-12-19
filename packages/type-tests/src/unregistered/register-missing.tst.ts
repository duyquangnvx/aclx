import { defineCli, defineCommand } from "@aclx/core";
import { testCli } from "@aclx/core/testing";
import { expect, test } from "tstyche";
import { z } from "zod";

const greet = defineCommand({
  description: "Say hello",
  output: z.string(),
  execution: { effect: "read" },
  run: () => "hello",
});

const cli = defineCli({
  name: "demo",
  commands: { greet: async () => ({ input: greet.input, default: greet }) },
});

test("a typed run without a registered CLI is an error naming the declare module block", () => {
  expect(testCli(cli).run("greet")).type.toRaiseError(
    "Typed runs need the CLI registered: declare module '@aclx/core' { interface Register { cli: typeof cli } }",
  );
});

test("the argv form needs no registration", () => {
  expect(testCli(cli).run).type.toBeCallableWith(["greet"]);
});

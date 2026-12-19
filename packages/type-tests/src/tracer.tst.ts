import { defineCli, defineCommand, type DiscoveryEnvelope, type Envelope } from "@aclx/core";
import { testCli } from "@aclx/core/testing";
import { expect, test } from "tstyche";
import { z } from "zod";

const greet = defineCommand({
  description: "Say hello",
  output: z.object({ message: z.string() }),
  execution: { effect: "read" },
  run: () => ({ message: "hello" }),
});

test("a handler must return the declared output", () => {
  expect(defineCommand).type.not.toBeCallableWith({
    description: "Say hello",
    output: z.object({ message: z.string() }),
    execution: { effect: "read" },
    run: () => ({ message: 1 }),
  });
});

test("execution takes an inline literal without as const", () => {
  expect(greet.execution).type.toBe<{ readonly effect: "read" }>();
});

test("testCli runs an argv and returns an Envelope, or null for text output", async () => {
  const cli = defineCli({
    name: "fixture",
    commands: { greet: async () => ({ input: greet.input, default: greet }) },
  });
  const result = await testCli(cli).run(["greet"]);
  expect(result.envelope).type.toBe<Envelope | DiscoveryEnvelope | null>();
  expect(result.exitCode).type.toBe<number>();
});

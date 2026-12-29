import { defineCli, defineCommand, fail, next, type Suggestion } from "@aclx/core";
import { assertFail, assertOk, testCli } from "@aclx/core/testing";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

import { cli } from "./app/cli.ts";
import close from "./app/commands/close.ts";

describe("next()", () => {
  test("takes a leaf Command path of the registered CLI and returns a Suggestion", () => {
    expect(next("issue reopen", { id: "1" })).type.toBe<Suggestion>();
    expect(next).type.not.toBeCallableWith("open", { id: "1" });
    expect(next).type.not.toBeCallableWith("reopen", { id: "1" });
    expect(next).type.not.toBeCallableWith("issue", { id: "1" });
  });

  test("types the input through the target's input export", () => {
    expect(next).type.toBeCallableWith("close", { id: "1", reason: "dup" });
    expect(next).type.not.toBeCallableWith("close", { id: 1 });
    expect(next).type.not.toBeCallableWith("close", { id: "1", reason: "later" });
    expect(next).type.not.toBeCallableWith("close", { id: "1", bogus: 1 });
    expect(next).type.not.toBeCallableWith("close");
  });

  test("lets the input go when the target requires no field", () => {
    expect(next).type.toBeCallableWith("status");
    expect(next).type.toBeCallableWith("status", { detailed: true });
  });

  test("keeps commands that suggest themselves, each other or another command typed", () => {
    expect(cli.name).type.toBe<"tracker">();
    expect(close.output).type.toBe<z.ZodObject<{ id: z.ZodString; closed: z.ZodBoolean }>>();
    expect(testCli(cli).run("close", { id: "1" })).type.not.toBe<unknown>();
  });

  test("keeps the plan and the codes of commands whose plans suggest each other typed", async () => {
    const result = await testCli(cli).run("close", { id: "1" }, { flags: { dryRun: true } });

    expect(assertFail).type.not.toBeCallableWith(result, "RATE_LIMITED");
    assertOk(result);
    expect(result.envelope.plan).type.toBe<{ closes: string }>();
  });

  test("is the command option of fail()", () => {
    expect(fail).type.toBeCallableWith("CONFLICT", { command: next("status") });
    expect(fail).type.not.toBeCallableWith("CONFLICT", { command: "status" });
  });

  test("is suggested by a handler that reads its input, whatever the Idempotency", () => {
    const reading = {
      description: "Act",
      input: { id: z.string() },
      output: z.string(),
      errors: ["CONFLICT"],
    } as const;

    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "keyed" },
      run: async ({ input: { id } }) => {
        if (id === "") return fail("CONFLICT", { command: next("status") });
        return id;
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "none" },
      run: ({ input: { id } }) =>
        id === ""
          ? fail("CONFLICT", { outcome: "unknown", command: next("issue reopen", { id }) })
          : id,
    });
  });
});

const inputless = defineCommand({
  description: "Take no input",
  output: z.string(),
  execution: { effect: "read" },
  run: () => "1",
});

const shape = { id: z.string() };

const paired = defineCommand({
  input: shape,
  description: "Pair its input",
  output: z.string(),
  execution: { effect: "read" },
  run: () => "1",
});

const drifted = defineCommand({
  input: { id: z.number() },
  description: "Pass another input",
  output: z.string(),
  execution: { effect: "read" },
  run: () => "1",
});

describe("defineCli", () => {
  test("requires every command module to export input, naming every path that does not", () => {
    expect(
      defineCli({
        name: "demo",
        commands: {
          fine: async () => ({ input: shape, default: paired }),
          legacy: async () => ({ default: paired }),
          bare: async () => ({ default: inputless }),
        },
      }),
    ).type.toRaiseError(
      /(?=[\s\S]*Command 'legacy' must export const input)(?=[\s\S]*Command 'bare' must export const input)/,
    );
  });
});

describe("testCli", () => {
  test("requires every input export to have the type passed to defineCommand, naming every path where it differs", () => {
    const app = defineCli({
      name: "demo",
      commands: {
        fine: async () => ({ input: shape, default: paired }),
        drift: async () => ({ input: shape, default: drifted }),
        other: async () => ({ input: { id: z.boolean() }, default: paired }),
      },
    });

    expect(testCli(app)).type.toRaiseError(
      /(?=[\s\S]*Command 'drift' must export as input)(?=[\s\S]*Command 'other' must export as input)/,
    );
  });
});

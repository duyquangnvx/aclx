import { defineCli, defineCommand, type Example, t } from "@aclx/core";
import { type CliProblem, checkCli } from "@aclx/core/testing";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const input = {
  id: z.string(),
  count: z.number().default(1),
  at: z.string().transform((text) => new Date(text)),
  photo: t.file().optional(),
};

const base = {
  description: "Close an issue",
  input,
  output: z.null(),
  execution: { effect: "read" },
  run: () => null,
} as const;

describe("examples", () => {
  test("take the input as an agent passes it: defaults optional, transforms before, Resource types as their wire", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      examples: [
        { description: "Close one", input: { id: "42", at: "2026-01-01" } },
        {
          description: "Attach a photo",
          input: { id: "42", at: "2026-01-01", count: 2, photo: "./a.png" },
        },
      ],
    });
  });

  test("reject a missing field, a wrong type and an unknown key", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      examples: [{ description: "No id", input: { at: "2026-01-01" } }],
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      examples: [{ description: "A number id", input: { id: 42, at: "2026-01-01" } }],
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      examples: [{ description: "Extra", input: { id: "42", at: "2026-01-01", yes: true } }],
    });
  });

  test("need a description", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      examples: [{ input: { id: "42", at: "2026-01-01" } }],
    });
  });

  test("do not widen the inferred input", () => {
    const command = defineCommand({
      ...base,
      examples: [{ description: "Close one", input: { id: "42", at: "2026-01-01" } }],
    });

    expect(command.examples).type.toBe<
      | readonly Example<{
          id: string;
          count?: number | undefined;
          at: string;
          photo?: string | undefined;
        }>[]
      | undefined
    >();
  });
});

describe("checkCli", () => {
  const command = defineCommand(base);

  test("returns problems keyed by Command path and Example index", async () => {
    const cli = defineCli({
      name: "demo",
      commands: { close: async () => ({ input: command.input, default: command }) },
    });

    expect(await checkCli(cli)).type.toBe<readonly CliProblem[]>();
    expect<CliProblem>().type.toBe<{
      readonly path: string;
      readonly example?: number;
      readonly message: string;
      readonly thrown?: unknown;
    }>();
  });

  test("names every module whose input export's type differs from what it passes to defineCommand", () => {
    const cli = defineCli({
      name: "demo",
      commands: { close: async () => ({ input: { id: z.number() }, default: command }) },
    });

    expect(checkCli(cli)).type.toRaiseError(/Command 'close' must export as input/);
  });
});

import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { defineCli } from "../../index.ts";
import { testCli } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";

const arrived = z.object({ field: z.unknown() });

async function optionRow(field: z.ZodType): Promise<string> {
  const { stdout } = await taking(field).run(["take", "--help"]);
  const [, options = ""] = stdout.split("Options:\n");
  const [row = ""] = options.split("\n");
  return row.trim();
}

function taking(field: z.ZodType) {
  const command: LoadedCommand = {
    description: "Take a field",
    input: { field },
    output: z.unknown(),
    execution: { effect: "read" },
    errors: [],
    run: ({ input }) => input,
  };
  return testCli(
    defineCli({
      name: "fixture",
      commands: { take: async () => ({ input: command.input, default: command }) },
    }),
  );
}

async function taken(field: z.ZodType, texts: readonly string[]): Promise<unknown> {
  const argv = texts.map((text) => `--field=${text}`);
  const { envelope, exitCode } = await taking(field).run(["take", ...argv]);
  return envelope?.ok === true ? arrived.parse(envelope.data).field : exitCode;
}

type Given = {
  readonly schema: z.ZodType;
  readonly value: unknown;
  readonly texts: readonly string[];
};

const schemaIds = fc.uuid().map((id) => `shop/${id}`);

const { scalar } = fc.letrec<{ readonly scalar: Given }>((tie) => ({
  scalar: fc.oneof(
    { maxDepth: 3, withCrossShrink: true },
    fc.constantFrom<Given>(
      { schema: z.string(), value: "plum", texts: ["plum"] },
      { schema: z.string().min(2).describe("A fruit"), value: "plum", texts: ["plum"] },
      { schema: z.email(), value: "ada@example.com", texts: ["ada@example.com"] },
      { schema: z.enum(["plum", "fig"]), value: "plum", texts: ["plum"] },
      { schema: z.literal("plum"), value: "plum", texts: ["plum"] },
      { schema: z.literal(["plum", 1]), value: "plum", texts: ["plum"] },
      { schema: z.literal(["plum", null]), value: "plum", texts: ["plum"] },
      { schema: z.number(), value: 7, texts: ["7"] },
      { schema: z.int().min(1).max(9), value: 7, texts: ["7"] },
      { schema: z.boolean(), value: true, texts: ["true"] },
    ),
    tie("scalar").map((given) => ({ ...given, schema: given.schema.nullable() })),
    fc
      .tuple(tie("scalar"), schemaIds)
      .map(([given, id]) => ({ ...given, schema: given.schema.meta({ id }) })),
    fc.tuple(tie("scalar"), tie("scalar")).map(([given, other]) => ({
      ...given,
      schema: z.union([given.schema, other.schema]),
    })),
  ),
}));

const lists = fc
  .tuple(
    scalar,
    fc.constantFrom(
      (item: z.ZodType): z.ZodType => z.array(item),
      (item: z.ZodType): z.ZodType => z.array(item).nullable(),
      (item: z.ZodType): z.ZodType => z.tuple([item], item),
    ),
    fc.option(schemaIds),
  )
  .map(([{ schema, value, texts }, listOf, id]): Given => {
    const list = listOf(schema);
    return {
      schema: id === null ? list : list.meta({ id }),
      value: [value, value],
      texts: [...texts, ...texts],
    };
  });

describe("the form leaf --help gives a field", () => {
  test.each([
    ["nullable text", z.string().nullable(), "--field <string>  required"],
    [
      "nullable text with a description and a default",
      z.string().default("me").describe("The buyer").nullable(),
      '--field <string>  The buyer; default: "me"',
    ],
    [
      "one of two kinds of text",
      z.union([z.email(), z.literal("me")]),
      "--field <string>  required",
    ],
    ["text or a number", z.union([z.string(), z.number()]), "--field <json>  required; JSON text"],
    ["choices of mixed kinds", z.literal(["all", 1, null]), "--field <json>  required; JSON text"],
    [
      "a list of objects",
      z.array(z.object({ id: z.string() })),
      "--field <json>  required; JSON text",
    ],
    ["a list or null", z.array(z.string()).nullable(), "--field <json>  required; JSON text"],
    [
      "text with a schema id",
      z.string().describe("The order").meta({ id: "help/Order" }),
      "--field <string>  The order; required",
    ],
    [
      "choices with a schema id, or null",
      z.enum(["open", "closed"]).meta({ id: "help/State" }).nullable(),
      "--field <open|closed>  required",
    ],
    [
      "a list of choices with a schema id",
      z.array(z.enum(["low", "high"]).meta({ id: "help/Level" })),
      "--field <low|high>...  required; repeat for more",
    ],
    [
      "a list of numbers with a schema id",
      z.array(z.int().min(1).max(9).meta({ id: "help/Port" })),
      "--field <integer>...  required; from 1 to 9; repeat for more",
    ],
  ])("is that of %s", async (_, field, row) => {
    expect(await optionRow(field)).toBe(row);
  });

  test("is the one Binding takes", async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(scalar, lists), async ({ schema, value, texts }) => {
        const takesJson = (await optionRow(schema)).endsWith("JSON text");
        const json = JSON.stringify(value);
        const isItsOwnJson = json === texts.join();

        expect(await taken(schema, texts)).toEqual(takesJson && !isItsOwnJson ? 2 : value);
        expect(await taken(schema, takesJson ? [json] : texts)).toEqual(value);
      }),
    );
  });
});

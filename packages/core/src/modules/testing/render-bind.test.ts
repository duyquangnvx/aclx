import * as fc from "fast-check";
import { z } from "zod";
import { expect, test } from "vitest";

import { defineCli, defineCommand } from "../../index.ts";
import { type RunResult, testCli } from "../../testing.ts";

type Kind = {
  readonly schema: z.ZodType;
  readonly value: fc.Arbitrary<unknown>;
  readonly scalar: boolean;
  readonly array: boolean;
};

const awkward = fc.oneof(
  fc.string(),
  fc.string({ unit: "binary" }),
  fc.constantFrom(
    "",
    "-",
    "--",
    "-h",
    "--help",
    "--context",
    "--input",
    "--version",
    "=",
    "--x=y",
    "-5",
  ),
);
const number = fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Object.is(n, -0));
const shortArray = <T>(item: fc.Arbitrary<T>) => fc.array(item, { maxLength: 3 });

const KINDS: Readonly<Record<string, Kind>> = {
  string: { schema: z.string(), value: awkward, scalar: true, array: false },
  number: { schema: z.number(), value: number, scalar: true, array: false },
  integer: { schema: z.number().int(), value: fc.integer(), scalar: true, array: false },
  boolean: { schema: z.boolean(), value: fc.boolean(), scalar: true, array: false },
  choice: {
    schema: z.enum(["a", "-b", "--context"]),
    value: fc.constantFrom("a", "-b", "--context"),
    scalar: true,
    array: false,
  },
  strings: { schema: z.array(z.string()), value: shortArray(awkward), scalar: false, array: true },
  numbers: { schema: z.array(z.number()), value: shortArray(number), scalar: false, array: true },
  booleans: {
    schema: z.array(z.boolean()),
    value: shortArray(fc.boolean()),
    scalar: false,
    array: true,
  },
  object: {
    schema: z.object({ name: z.string(), size: z.number().optional() }),
    value: fc.record({ name: awkward, size: number }, { requiredKeys: ["name"] }),
    scalar: false,
    array: false,
  },
  union: {
    schema: z.union([z.string(), z.number()]),
    value: fc.oneof(awkward, number),
    scalar: false,
    array: false,
  },
  records: {
    schema: z.array(z.object({ id: z.number() })),
    value: shortArray(fc.record({ id: number })),
    scalar: false,
    array: false,
  },
};

const KEYS = ["title", "count", "dueDate", "tags", "owner", "amount", "nickName", "items"] as const;

type FieldPlan = {
  readonly key: string;
  readonly kind: Kind;
  readonly optional: boolean;
  readonly nullable: boolean;
  readonly fallback: string | undefined;
};

const fieldPlan = (key: string): fc.Arbitrary<FieldPlan> =>
  fc
    .record({
      kind: fc.constantFrom(...Object.values(KINDS)),
      optional: fc.boolean(),
      nullable: fc.boolean(),
      withDefault: fc.boolean(),
    })
    .map(({ kind, optional, nullable, withDefault }) => ({
      key,
      kind,
      optional,
      nullable,
      fallback: withDefault && kind === KINDS["string"] ? "fallback" : undefined,
    }));

function schemaOf({ kind, optional, nullable, fallback }: FieldPlan): z.ZodType {
  const base = nullable ? kind.schema.nullable() : kind.schema;
  if (fallback !== undefined) return base.default(fallback);
  return optional ? base.optional() : base;
}

function positionalsOf(fields: readonly FieldPlan[], take: readonly boolean[]): string[] {
  const required = (field: FieldPlan): boolean => !field.optional && field.fallback === undefined;
  const scalars = fields.filter((field, index) => take[index] === true && field.kind.scalar);
  const ordered = [...scalars.filter(required), ...scalars.filter((field) => !required(field))];
  const last = fields.find(
    (field, index) => take[index] === false && field.kind.array && !field.nullable,
  );
  const lastFits = last !== undefined && (!required(last) || ordered.every(required));
  return [...ordered, ...(lastFits ? [last] : [])].map((field) => field.key);
}

function documentOf(fields: readonly FieldPlan[]): fc.Arbitrary<Record<string, unknown>> {
  const entries = fields.map((field) => {
    const value = field.nullable ? fc.oneof(field.kind.value, fc.constant(null)) : field.kind.value;
    const absent = field.optional || field.fallback !== undefined;
    return absent ? fc.option(value, { nil: undefined }) : value;
  });
  return fc.tuple(...entries).map((values) =>
    Object.fromEntries(
      values.flatMap((value, index) => {
        const field = fields[index];
        return value === undefined || field === undefined ? [] : [[field.key, value]];
      }),
    ),
  );
}

const scenario = fc
  .uniqueArray(fc.constantFrom(...KEYS), { minLength: 1, maxLength: KEYS.length })
  .chain((keys) => fc.tuple(...keys.map(fieldPlan)))
  .chain((fields) =>
    fc.record({
      fields: fc.constant(fields),
      positional: fc
        .array(fc.boolean(), { minLength: fields.length, maxLength: fields.length })
        .map((take) => positionalsOf(fields, take)),
      document: documentOf(fields),
    }),
  );

type UntypedRun = (path: string, input: Readonly<Record<string, unknown>>) => Promise<RunResult>;

const PROPERTY_RUNS = 300;

test("a typed run delivers to the handler exactly the parsed Input document", async () => {
  await fc.assert(
    fc.asyncProperty(scenario, async ({ fields, positional, document }) => {
      const shape = Object.fromEntries(fields.map((field) => [field.key, schemaOf(field)]));
      const delivered: unknown[] = [];
      const command = defineCommand({
        description: "Record the input",
        input: shape,
        output: z.object({}),
        execution: { effect: "read" },
        cli: { positional },
        run: ({ input }) => {
          delivered.push(input);
          return {};
        },
      });
      const cli = defineCli({
        name: "generated",
        commands: { record: async () => ({ input: command.input, default: command }) },
      });
      const client = testCli(cli);
      const run = client.run as UntypedRun;

      const result = await run("record", document);

      expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true } });
      expect(delivered).toStrictEqual([z.object(shape).parse(document)]);
    }),
    { numRuns: PROPERTY_RUNS },
  );
});

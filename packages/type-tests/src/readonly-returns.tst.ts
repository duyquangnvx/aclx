import { collection, defineCommand, fail, page, t } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const Report = z.object({
  names: z.array(z.string()),
  range: z.tuple([z.number(), z.number()]),
  labels: z.tuple([z.string()], z.number()),
  owners: z.array(z.object({ id: z.number(), teams: z.array(z.string()).optional() })),
  byState: z.record(z.string(), z.array(z.number())),
  either: z.union([z.string(), z.array(z.string())]),
  last: z.array(z.string()).nullable(),
});

interface ReadonlyReport {
  readonly names: readonly string[];
  readonly range: readonly [number, number];
  readonly labels: readonly [string, ...number[]];
  readonly owners: readonly { readonly id: number; readonly teams?: readonly string[] }[];
  readonly byState: Readonly<Record<string, readonly number[]>>;
  readonly either: string | readonly string[];
  readonly last: readonly string[] | null;
}

declare const report: ReadonlyReport;

declare const names: readonly string[];

const read = { description: "Report", execution: { effect: "read" } } as const;

const write = {
  description: "Report",
  output: z.null(),
  execution: { effect: "write", idempotency: "none" },
  run: () => null,
} as const;

describe("a handler's returned value", () => {
  test("may hold readonly arrays, tuples and properties at any depth", () => {
    expect(defineCommand).type.toBeCallableWith({ ...read, output: Report, run: () => report });
    expect(defineCommand).type.toBeCallableWith({
      ...read,
      output: Report,
      run: async () => report,
    });
    expect(defineCommand).type.toBeCallableWith({
      ...read,
      output: z.array(z.string()),
      run: () => names,
    });
  });

  test("may hold them beside a Resource type", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...read,
      output: z.object({ file: t.file(), report: Report }),
      run: () => ({ file: new Uint8Array(), report }),
    });
  });

  test("may hold them in the items of a Collection", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...read,
      output: collection(Report),
      run: () => page([report]),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output: collection(Report),
      run: () => page([{ ...report, names: [1] }]),
    });
  });

  test("may still be mutable", () => {
    defineCommand({
      ...read,
      output: Report,
      run: (): z.input<typeof Report> => ({
        names: ["a"],
        range: [1, 2],
        labels: ["a", 1, 2],
        owners: [{ id: 1, teams: ["a"] }],
        byState: { open: [1] },
        either: ["a"],
        last: null,
      }),
    });
  });

  test("may be one constant, literals and tuples included", () => {
    const output = z.object({
      state: z.enum(["open", "closed"]),
      size: z.tuple([z.number(), z.number()]),
      steps: z.array(z.discriminatedUnion("kind", [z.object({ kind: z.literal("add") })])),
    });
    expect(defineCommand).type.toBeCallableWith({
      ...read,
      output,
      run: () => ({ state: "open", size: [1, 2], steps: [{ kind: "add" }] }) as const,
    });
  });

  test("keeps dates, branded text and unknown fields as they are", () => {
    const output = z.object({
      at: z.date(),
      id: z.string().brand<"Id", "inout">(),
      more: z.unknown(),
    });
    const id = output.shape.id.parse("a");
    expect(defineCommand).type.toBeCallableWith({
      ...read,
      output,
      run: () => ({ at: new Date(), id, more: 1 }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output,
      run: () => ({ at: {}, id, more: 1 }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output,
      run: () => ({ at: new Date(), id: "a", more: 1 }),
    });
  });

  test("may be anything where the output is z.any()", () => {
    defineCommand({ ...read, output: z.any(), run: () => 1 });
    defineCommand({
      ...read,
      output: z.object({ raw: z.any(), names: z.array(z.string()) }),
      run: () => ({ raw: { deep: [1, "a"] }, names }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output: z.object({ raw: z.any(), names: z.array(z.string()) }),
      run: () => ({ raw: 1, names: [1] }),
    });
  });

  test("may be anything in a z.any() beside a Resource type", () => {
    const output = z.object({ file: t.file(), raw: z.any() });
    defineCommand({ ...read, output, run: () => ({ file: new Uint8Array(), raw: 1 }) });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output,
      run: () => ({ file: 1, raw: 1 }),
    });
  });

  test("of the wrong shape is a type error that names the mismatch", () => {
    const output = z.object({
      names: z.array(z.string()),
      range: z.tuple([z.number(), z.number()]),
    });
    const numbers: readonly number[] = [1];
    const range = [1, 2] as const;
    const short = [1] as const;
    expect(
      defineCommand({ ...read, output, run: () => ({ names: numbers, range }) }),
    ).type.toRaiseError("Type 'readonly number[]' is not assignable to type 'readonly string[]'");
    expect(
      defineCommand({ ...read, output, run: () => ({ names, range: short }) }),
    ).type.toRaiseError(
      "Type 'readonly [1]' is not assignable to type 'readonly [number, number]'",
    );
    expect(defineCommand({ ...read, output, run: () => ({ names }) })).type.toRaiseError(
      "Property 'range' is missing in type '{ names: readonly string[]; }'",
    );
  });
});

describe("a plan's returned value", () => {
  test("may hold readonly arrays, tuples and properties at any depth", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...write,
      planOutput: Report,
      plan: () => report,
    });
    expect(defineCommand).type.toBeCallableWith({
      ...write,
      planOutput: Report,
      plan: async () => report,
    });
  });

  test("may hold them in one branch and be fail() in another", () => {
    defineCommand({
      ...write,
      errors: ["NOT_FOUND"],
      planOutput: Report,
      plan: () => (names.length === 0 ? fail("NOT_FOUND") : report),
    });
    defineCommand({
      ...write,
      errors: ["NOT_FOUND"],
      planOutput: Report,
      plan: async () => {
        if (names.length === 0) return fail("NOT_FOUND");
        return report;
      },
    });
  });

  test("may write a tuple in place", () => {
    defineCommand({
      ...write,
      planOutput: z.object({ range: z.tuple([z.number(), z.number()]) }),
      plan: ({ warn }) => {
        warn("planned");
        return { range: [1, 2] };
      },
    });
  });

  test("of the wrong shape is a type error", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...write,
      planOutput: Report,
      plan: () => ({ ...report, names: [1] }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...write,
      planOutput: Report,
      plan: () => ({ names }),
    });
  });
});

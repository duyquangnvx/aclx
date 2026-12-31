import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { defineCli, defineCommand, t } from "../../index.ts";
import { testCli } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";

type Output = {
  readonly schema: z.ZodType;
  readonly value: unknown;
  readonly isPrintable: boolean;
};

const Node: z.ZodType = z.lazy(() => z.object({ id: z.string(), next: Node.nullable() }));

const Tree = z
  .object({
    id: z.string(),
    get left() {
      return z.unknown().pipe(Tree).optional();
    },
  })
  .meta({ id: "help/Tree" });

const wrappers: readonly ((output: Output) => z.ZodType)[] = [
  ({ schema }) => schema.nullable(),
  ({ schema }) => schema.optional(),
  ({ schema }) => z.exactOptional(schema),
  ({ schema }) => z.nonoptional(schema.optional()),
  ({ schema }) => schema.readonly(),
  ({ schema, value }) => schema.prefault(value),
  ({ schema, value }) => schema.catch(value),
  ({ schema }) => z.unknown().pipe(schema),
  ({ schema }) => z.preprocess((value) => value, schema),
  ({ schema }) => z.lazy(() => schema),
];

const { output, fields } = fc.letrec<{ readonly output: Output; readonly fields: Output }>(
  (tie) => ({
    output: fc.oneof(
      { maxDepth: 4, withCrossShrink: true },
      fc.constantFrom<Output>(
        { schema: z.string(), value: "text", isPrintable: true },
        { schema: z.email(), value: "ada@example.com", isPrintable: true },
        { schema: z.number(), value: 7, isPrintable: true },
        { schema: z.enum(["open", "closed"]), value: "open", isPrintable: true },
        { schema: z.null(), value: null, isPrintable: true },
        { schema: z.date(), value: new Date(0), isPrintable: true },
        { schema: z.stringbool(), value: "yes", isPrintable: true },
        { schema: z.templateLiteral(["v", z.number()]), value: "v7", isPrintable: true },
        { schema: z.union([z.string(), z.number()]), value: 7, isPrintable: true },
        { schema: z.intersection(z.string(), z.email()), value: "a@b.co", isPrintable: true },
        { schema: z.success(z.string()), value: "text", isPrintable: true },
        { schema: z.intersection(z.string(), z.unknown()), value: "text", isPrintable: true },
        { schema: z.unknown(), value: { any: "thing" }, isPrintable: false },
        { schema: z.record(z.string(), z.number()), value: { count: 1 }, isPrintable: false },
        { schema: z.tuple([z.string()]), value: ["one"], isPrintable: false },
        { schema: Node, value: { id: "a", next: { id: "b", next: null } }, isPrintable: false },
        { schema: Tree, value: { id: "a", left: { id: "b" } }, isPrintable: false },
      ),
      tie("output").map(({ schema, value }) => ({
        schema: z.array(schema),
        value: [value],
        isPrintable: false,
      })),
      fc
        .tuple(tie("output"), fc.constantFrom(...wrappers))
        .map(([inner, wrap]) => ({ ...inner, schema: wrap(inner) })),
      fc
        .tuple(tie("output"), fc.uuid())
        .map(([inner, id]) => ({ ...inner, schema: inner.schema.meta({ id: `shop/${id}` }) })),
      fc.tuple(tie("output"), tie("output")).map(([first, second]) => ({
        schema: z.union([first.schema, second.schema]),
        value: first.value,
        isPrintable: false,
      })),
      fc.tuple(tie("fields"), tie("output")).map(([left, right]) => ({
        schema: z.intersection(left.schema, z.object({ side: right.schema })),
        value: Object.assign({ side: right.value }, left.value),
        isPrintable: left.isPrintable && right.isPrintable,
      })),
      tie("fields"),
    ),
    fields: fc
      .dictionary(fc.constantFrom("id", "owner", "tags", "dotted.key"), tie("output"), {
        minKeys: 1,
      })
      .map((entries) => ({
        schema: z.object(
          Object.fromEntries(Object.entries(entries).map(([key, { schema }]) => [key, schema])),
        ),
        value: Object.fromEntries(Object.entries(entries).map(([key, { value }]) => [key, value])),
        isPrintable: Object.entries(entries).every(
          ([key, { isPrintable }]) => isPrintable && !key.includes("."),
        ),
      })),
  }),
);

const outputs = fc.oneof(
  { weight: 4, arbitrary: fields },
  { weight: 1, arbitrary: output.map((whole) => ({ ...whole, isPrintable: false })) },
);

function returning({ schema, value }: Output) {
  const command: LoadedCommand = {
    description: "Show it",
    output: schema,
    execution: { effect: "read" },
    errors: [],
    run: () => value,
  };
  return testCli(
    defineCli({
      name: "fixture",
      commands: { show: async () => ({ input: command.input, default: command }) },
    }),
  );
}

type Printed = { readonly path: string; readonly stdout: string };

function scalarsIn(data: unknown, keys: readonly string[] = []): readonly Printed[] {
  if (Array.isArray(data)) return [];
  if (typeof data === "object" && data !== null) {
    return Object.entries(data).flatMap(([key, value]) => scalarsIn(value, [...keys, key]));
  }
  const text = typeof data === "string" ? data : JSON.stringify(data);
  return [{ path: keys.join("."), stdout: data === null ? "" : `${text}\n` }];
}

function listedPaths(text: string): readonly { readonly path: string; readonly marked: boolean }[] {
  const [, returns = ""] = text.split("Returns (paths for --value):\n");
  const [rows = ""] = returns.split("\n\n");
  return rows.split("\n").map((row) => {
    const [label = "", type = ""] = row.trim().split(/ {2,}/u);
    return {
      path: label === "(the whole of data)" ? "" : label,
      marked: type.endsWith("; not for --value"),
    };
  });
}

describe("the paths leaf --help lists", () => {
  test("keep every returned field and mark the ones --value refuses", async () => {
    const show = defineCommand({
      input: {},
      description: "Show a transcript",
      output: z.object({
        id: z.string(),
        script: z.union([z.string(), t.file()]),
        tags: z.union([z.string(), z.array(z.string())]),
        lines: z.array(z.string()),
        extra: z.record(z.string(), z.string()),
        raw: z.unknown(),
      }),
      execution: { effect: "read" },
      run: () => ({ id: "1", script: "Hi", tags: "a", lines: [], extra: {}, raw: null }),
    });
    const transcripts = defineCli({
      name: "fixture",
      commands: { show: async () => ({ input: show.input, default: show }) },
    });

    expect((await testCli(transcripts).run(["show", "--help"])).stdout)
      .toContain(`Returns (paths for --value):
  id               string
  script           string; not for --value
  script.path      string
  script.mimeType  string
  script.size      number
  tags             string or array; not for --value
  lines            array; not for --value
  extra            object; not for --value
  raw              unknown; not for --value

`);
  });

  const id = z.string();
  const Album: z.ZodType = z.lazy(() => z.object({ id, cover: Photo.nullable() }));
  const Photo: z.ZodType = z.lazy(() => z.object({ id, album: Album }));
  const Both: z.ZodType = z.intersection(
    z.object({ id }).meta({ id: "help/Both" }),
    z.object({ next: z.lazy(() => Both).nullable() }),
  );

  test.each([
    [
      "a lazy schema that builds a new object each time",
      Node,
      { id: "a", next: null },
      "  id    string\n  next  object or null; not for --value\n",
    ],
    [
      "two lazy schemas that lead to each other",
      Album,
      { id: "a", cover: null },
      "  id     string\n  cover  object or null; not for --value\n",
    ],
    [
      "a recursive intersection with a schema id on one side",
      Both,
      { id: "a", next: null },
      "  id       string\n  next.id  string or null\n  next     object or null; not for --value\n",
    ],
    [
      "two schemas with the same id",
      z.object({
        id: id.meta({ id: "help/Same" }),
        sum: z.object({ amount: z.number() }).meta({ id: "help/Same" }),
      }),
      { id: "a", sum: { amount: 7 } },
      "  id          string\n  sum.amount  number\n",
    ],
    [
      "a schema with an id that holds a slash",
      z.object({ id }).meta({ id: "shop/Order" }),
      { id: "a" },
      "  id  string\n",
    ],
    [
      "an intersection whose sides share a field",
      z.intersection(
        z.object({ id, sum: z.number().nullable() }),
        z.looseObject({ id: z.unknown(), sum: z.unknown() }),
      ),
      { id: "a", sum: null },
      "  id   string\n  sum  number or null\n",
    ],
    [
      "z.success()",
      z.object({ id, isMail: z.success(z.email()) }),
      { id: "a", isMail: "a@b.co" },
      "  id      string\n  isMail  boolean\n",
    ],
    [
      "a field with a type of its own",
      z.object({ id: id.meta({ type: "currency" }) }),
      { id: "a" },
      "  id  string\n",
    ],
  ])("are those of %s", async (_, schema, value, rows) => {
    const show = returning({ schema, value, isPrintable: true });

    expect((await show.run(["show", "--help"])).stdout).toContain(
      `Returns (paths for --value):\n${rows}\n`,
    );
    expect(await show.run(["show", "--value", "id"])).toMatchObject({ stdout: "a\n" });
  });

  test("print with --value when unmarked and are refused by it when marked", async () => {
    await fc.assert(
      fc.asyncProperty(outputs, async (declared) => {
        const show = returning(declared);
        const listed = listedPaths((await show.run(["show", "--help"])).stdout);
        expect(listed).not.toEqual([]);

        for (const { path, marked } of listed) {
          const result = await show.run(["show", `--value=${path}`]);
          const code = result.envelope?.ok === false ? result.envelope.error.code : null;
          expect({ path, exitCode: result.exitCode, code }).toEqual(
            marked
              ? { path, exitCode: 2, code: "INVALID_INPUT" }
              : { path, exitCode: 0, code: null },
          );
        }
      }),
    );
  });

  test("name every scalar of data that is reached through objects, as --value prints it", async () => {
    await fc.assert(
      fc.asyncProperty(outputs, async (declared) => {
        const show = returning(declared);
        const listed = listedPaths((await show.run(["show", "--help"])).stdout);
        const marked = listed.filter((row) => row.marked).map(({ path }) => path);
        const { envelope } = await show.run(["show"]);
        const data = envelope?.ok === true && "data" in envelope ? envelope.data : undefined;
        const unmarked = scalarsIn(data).filter(
          ({ path }) => !marked.some((at) => at === "" || `${path}.`.startsWith(`${at}.`)),
        );

        expect(envelope).toMatchObject({ ok: true });
        expect(declared.isPrintable ? marked : []).toEqual([]);
        expect(listed.map(({ path }) => path)).toEqual(
          expect.arrayContaining(unmarked.map(({ path }) => path)),
        );
        for (const { path, stdout } of unmarked) {
          const result = await show.run(["show", `--value=${path}`]);
          expect({ path, exitCode: result.exitCode, stdout: result.stdout }).toEqual({
            path,
            exitCode: 0,
            stdout,
          });
        }
      }),
    );
  });
});

import { z } from "zod";
import { describe, expect, test } from "vitest";

import { defineCli, defineCommand } from "../../index.ts";
import { testCli } from "../../testing.ts";
import type { Letter } from "./checks.ts";

type Shape = Readonly<Record<string, z.ZodType>>;
type Options = {
  readonly positional?: readonly string[];
  readonly alias?: Readonly<Partial<Record<string, Letter>>>;
  readonly file?: readonly string[];
};

const echo = z.object({ input: z.record(z.string(), z.unknown()) });

function echoCommand(input: Shape, cli?: Options) {
  return defineCommand({
    description: "Echo the input",
    input,
    output: echo,
    execution: { effect: "read" },
    ...(cli === undefined ? {} : { cli }),
    run: ({ input: received }) => ({ input: received }),
  });
}

async function run(input: Shape, argv: readonly string[], cli?: Options) {
  const command = echoCommand(input, cli);
  const app = defineCli({
    name: "fixture",
    commands: { echo: async () => ({ input: command.input, default: command }) },
  });
  return testCli(app).run(["echo", ...argv]);
}

async function envelopeOf(input: Shape, argv: readonly string[], cli?: Options) {
  const { envelope } = await run(input, argv, cli);
  if (envelope === null) throw new Error("Expected a Run Envelope, got text on stdout");
  return envelope;
}

async function delivered(input: Shape, argv: readonly string[], cli?: Options): Promise<unknown> {
  const envelope = await envelopeOf(input, argv, cli);
  return envelope.ok ? envelope.data : envelope.error;
}

async function issues(input: Shape, argv: readonly string[], cli?: Options): Promise<unknown> {
  const envelope = await envelopeOf(input, argv, cli);
  return envelope.ok || envelope.error.code !== "INVALID_INPUT" ? envelope : envelope.error.issues;
}

describe("a key binds to one kebab flag", () => {
  test("passes a string flag to the handler", async () => {
    expect(await delivered({ dueDate: z.string() }, ["--due-date", "tomorrow"])).toEqual({
      input: { dueDate: "tomorrow" },
    });
  });

  test("turns each capital into '-' and its lower case", async () => {
    expect(await delivered({ maxRetryCount: z.number() }, ["--max-retry-count", "3"])).toEqual({
      input: { maxRetryCount: 3 },
    });
  });

  test.each(["userID", "user_id", "user-id"])("rejects the key '%s' at defineCommand", (key) => {
    expect(() => echoCommand({ [key]: z.string() })).toThrow(
      `defineCommand: input key '${key}' must not have two capitals in a row, '_' or '-'`,
    );
  });

  test("rejects a key that starts with a capital at defineCommand", () => {
    expect(() => echoCommand({ Due: z.string() })).toThrow(
      "defineCommand: input key 'Due' must not start with a capital",
    );
  });
});

describe("argv strings become each field's wire type before the parse", () => {
  test("converts numbers, enums and JSON text", async () => {
    const input = {
      count: z.number().int(),
      level: z.enum(["low", "high"]),
      filter: z.object({ status: z.string() }),
    };
    const argv = ["--count", "2", "--level", "high", "--filter", '{"status":"open"}'];
    expect(await delivered(input, argv)).toEqual({
      input: { count: 2, level: "high", filter: { status: "open" } },
    });
  });

  test("keeps a string that looks like a number a string", async () => {
    expect(await delivered({ id: z.string() }, ["--id", "007"])).toEqual({ input: { id: "007" } });
  });

  test("reports a value that does not convert with the field path", async () => {
    expect(
      await issues({ count: z.number(), filter: z.object({}) }, [
        "--count",
        "two",
        "--filter",
        "{",
      ]),
    ).toEqual([
      { path: ["count"], kind: "invalid", message: "--count: Expected a number, got 'two'" },
      {
        path: ["filter"],
        kind: "invalid",
        message: expect.stringMatching(/^--filter: Expected JSON text: /v) as unknown,
      },
    ]);
  });
});

describe("a field whose schema has an id", () => {
  const order = z.string().meta({ id: "shop/Order~1" });

  test("takes plain text on its flag, as without the id", async () => {
    expect(
      await delivered({ order, before: order.nullable() }, ["--order", "o_1", "--before", "o_0"]),
    ).toEqual({ input: { order: "o_1", before: "o_0" } });
  });

  test("takes plain text as a positional", async () => {
    expect(await delivered({ order }, ["o_1"], { positional: ["order"] })).toEqual({
      input: { order: "o_1" },
    });
  });

  test("may be in cli.file", async () => {
    const command = echoCommand({ order }, { file: ["order"] });
    const app = defineCli({
      name: "fixture",
      commands: { echo: async () => ({ input: command.input, default: command }) },
    });

    expect(await testCli(app).run(["echo", "--order-file", "-"], { stdin: "o_1" })).toMatchObject({
      envelope: { ok: true, data: { input: { order: "o_1" } } },
    });
  });

  test("is repeated when it is a list", async () => {
    const orders = z.array(order).meta({ id: "Orders" });

    expect(await delivered({ orders }, ["--orders", "o_1", "--orders", "o_2"])).toEqual({
      input: { orders: ["o_1", "o_2"] },
    });
  });

  test("is a switch when it is a boolean", async () => {
    const gift = z.boolean().meta({ id: "Gift" });

    expect(await delivered({ gift }, ["--gift"])).toEqual({ input: { gift: true } });
    expect(await delivered({ gift }, ["--no-gift"])).toEqual({ input: { gift: false } });
    expect(await issues({ gift }, ["--gift", "true"])).toEqual([
      { path: [], kind: "invalid", message: "Unexpected argument 'true'" },
    ]);
  });

  test("still takes JSON text when it holds an object", async () => {
    const size = z.object({ width: z.number() }).meta({ id: "shop/Size" });

    expect(await delivered({ size }, ["--size", '{"width":40}'])).toEqual({
      input: { size: { width: 40 } },
    });
  });

  test("still takes JSON text when it is a union that holds itself", async () => {
    const text: z.ZodType = z.lazy(() => z.union([z.string(), text]));

    expect(await delivered({ text }, ["--text", '"o_1"'])).toEqual({ input: { text: "o_1" } });
  });
});

describe("a field whose metadata holds a $ref of the author's own", () => {
  test.each([
    ["into another document", "https://example.com/order.json"],
    ["to a place that is not there", "#/components/schemas/Order"],
    ["to a definition that is not there", "#/$defs/toString"],
    ["to the whole schema", "#"],
    ["to itself", "#/$defs/binding~1Own"],
  ])("binds and is described as without it: %s", async (_, $ref) => {
    const id = $ref.endsWith("Own") ? { id: "binding/Own" } : {};
    const order = z.union([z.email(), z.literal("me")]).meta({ ...id, $ref });

    expect(await delivered({ order }, ["--order", "me"])).toEqual({ input: { order: "me" } });
    expect((await run({ order }, ["--help"])).stdout).toContain("  --order <string>  required\n");
    expect(await run({ order }, ["--schema"])).toMatchObject({ exitCode: 0 });
  });
});

describe("a boolean field", () => {
  const input = { force: z.boolean().optional() };

  test.each([
    [["--force"], true],
    [["--no-force"], false],
    [["--force=true"], true],
    [["--force=false"], false],
  ])("takes %j as %s", async (argv, value) => {
    expect(await delivered(input, argv)).toEqual({ input: { force: value } });
  });

  test("never consumes the next token", async () => {
    expect(await issues(input, ["--force", "false"])).toEqual([
      { path: [], kind: "invalid", message: "Unexpected argument 'false'" },
    ]);
  });

  test("rejects a value that is not true or false", async () => {
    expect(await issues(input, ["--force=yes"])).toEqual([
      { path: ["force"], kind: "invalid", message: "--force: Expected true or false, got 'yes'" },
    ]);
  });

  test("rejects a value on its --no- form", async () => {
    expect(await issues(input, ["--no-force=true"])).toEqual([
      { path: ["force"], kind: "invalid", message: "--no-force takes no value" },
    ]);
  });
});

describe("repeating a flag", () => {
  test("appends to an array of scalars", async () => {
    expect(await delivered({ tag: z.array(z.string()) }, ["--tag", "a", "--tag", "b"])).toEqual({
      input: { tag: ["a", "b"] },
    });
  });

  test("converts each array item and reports a bad one by index", async () => {
    expect(await issues({ port: z.array(z.number()) }, ["--port", "80", "--port", "x"])).toEqual([
      { path: ["port", 1], kind: "invalid", message: "--port: Expected a number, got 'x'" },
    ]);
  });

  test("fails for a single-value flag", async () => {
    expect(await issues({ title: z.string() }, ["--title", "a", "--title", "b"])).toEqual([
      {
        path: ["title"],
        kind: "source_conflict",
        message: "--title is given more than once; it takes a single value",
      },
    ]);
  });

  test("fails for a boolean given both ways", async () => {
    expect(await issues({ force: z.boolean() }, ["--force", "--no-force"])).toEqual([
      {
        path: ["force"],
        kind: "source_conflict",
        message: "--force is given more than once; it takes a single value",
      },
    ]);
  });
});

describe("a value-taking flag", () => {
  test("consumes the next token even when it starts with '-'", async () => {
    expect(await delivered({ title: z.string() }, ["--title", "--draft"])).toEqual({
      input: { title: "--draft" },
    });
  });

  test("takes its value after '='", async () => {
    expect(await delivered({ title: z.string() }, ["--title=a=b"])).toEqual({
      input: { title: "a=b" },
    });
  });

  test("never consumes '--', which always ends the flags", async () => {
    expect(await issues({ title: z.string() }, ["--title", "--", "--verbose"])).toEqual([
      { path: ["title"], kind: "invalid", message: "--title expects a value" },
      { path: [], kind: "invalid", message: "Unexpected argument '--verbose'" },
    ]);
  });

  test("reports a missing value at the end of argv", async () => {
    expect(await issues({ title: z.string() }, ["--title"])).toEqual([
      { path: ["title"], kind: "invalid", message: "--title expects a value" },
    ]);
  });
});

describe("positionals", () => {
  const input = {
    source: z.string(),
    target: z.string().optional(),
    rest: z.array(z.string()).optional(),
  };
  const cli = { positional: ["source", "target", "rest"] };

  test("bind in order, the last array taking the remaining tokens", async () => {
    expect(await delivered(input, ["a", "b", "c", "d"], cli)).toEqual({
      input: { source: "a", target: "b", rest: ["c", "d"] },
    });
  });

  test("have no flag form", async () => {
    expect(await issues(input, ["--source", "a"], cli)).toEqual([
      {
        path: [],
        kind: "unknown_flag",
        message: "Unknown flag '--source'; did you mean the argument <source>?",
      },
    ]);
  });

  test("take every token after '--'", async () => {
    expect(await delivered(input, ["--", "--source", "-x"], cli)).toEqual({
      input: { source: "--source", target: "-x" },
    });
  });

  test("take a non-empty list declared as a tuple with a rest", async () => {
    const names = z.tuple([z.string()], z.string());

    expect(await delivered({ names }, ["a", "b"], { positional: ["names"] })).toEqual({
      input: { names: ["a", "b"] },
    });
  });

  test("report an extra argument", async () => {
    expect(await issues({ name: z.string() }, ["a", "b"], { positional: ["name"] })).toEqual([
      { path: [], kind: "invalid", message: "Unexpected argument 'b'" },
    ]);
  });

  test.each([
    [{ positional: ["missing"] }, "defineCommand: positional 'missing' is not an input key"],
    [{ positional: ["source", "source"] }, "defineCommand: positional 'source' is listed twice"],
    [
      { positional: ["rest", "source"] },
      "defineCommand: positional 'rest' must be a scalar field, or an array of scalars in the last place",
    ],
    [
      { positional: ["filter"] },
      "defineCommand: positional 'filter' must be a scalar field, or an array of scalars in the last place",
    ],
    [
      { positional: ["target", "source"] },
      "defineCommand: positional 'source' is required and must come before every optional positional",
    ],
  ])("rejects %j at defineCommand", (options, message) => {
    expect(() => echoCommand({ ...input, filter: z.object({}) }, options)).toThrow(message);
  });
});

describe("aliases", () => {
  const input = { title: z.string(), force: z.boolean().optional() };
  const cli = { alias: { title: "t", force: "f" } } as const;

  test("stand for their flag", async () => {
    expect(await delivered(input, ["-t", "hello", "-f"], cli)).toEqual({
      input: { title: "hello", force: true },
    });
  });

  test("never bundle", async () => {
    expect(await issues(input, ["-ft", "hello"], cli)).toEqual([
      { path: [], kind: "unknown_flag", message: "Unknown flag '-ft'" },
      { path: [], kind: "invalid", message: "Unexpected argument 'hello'" },
      { path: ["title"], kind: "missing", message: "Missing --title" },
    ]);
  });

  test.each<[Options, string]>([
    [{ alias: { nope: "n" } }, "defineCommand: alias 'n' of 'nope' names no input key"],
    [
      { alias: { title: "t", force: "t" } },
      "defineCommand: alias 't' of 'force' is also the alias of 'title'",
    ],
    [
      { alias: { title: "t" }, positional: ["title"] },
      "defineCommand: alias 't' of 'title' names a positional, which has no flag",
    ],
  ])("rejects %j at defineCommand", (options, message) => {
    expect(() => echoCommand(input, options)).toThrow(message);
  });

  test("rejects an alias longer than one letter at defineCommand", () => {
    expect(() =>
      defineCommand({
        description: "Bad alias",
        input,
        output: z.null(),
        execution: { effect: "read" },
        // @ts-expect-error -- An alias of two letters is a type error too.
        cli: { alias: { title: "tt" } },
        run: () => null,
      }),
    ).toThrow("defineCommand: alias 'tt' of 'title' must be one letter");
  });
});

describe("input problems", () => {
  test("are all reported at once as INVALID_INPUT, exit 2", async () => {
    const result = await run({ title: z.string(), count: z.number().max(3) }, [
      "--count",
      "5",
      "--nope",
    ]);

    expect(result).toMatchObject({
      exitCode: 2,
      stdout: "",
      envelope: {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message: "Invalid input for echo",
          outcome: "not_started",
          recovery: { strategy: "correct_input" },
          issues: [
            { path: [], kind: "unknown_flag", message: "Unknown flag '--nope'" },
            { path: ["title"], kind: "missing", message: "Missing --title" },
            {
              path: ["count"],
              kind: "invalid",
              message: "--count: Too big: expected number to be <=3",
            },
          ],
        },
      },
    });
  });

  test("never reach the handler", async () => {
    let ran = false;
    const command = defineCommand({
      description: "Must not run",
      input: { title: z.string() },
      output: z.null(),
      execution: { effect: "read" },
      run: () => {
        ran = true;
        return null;
      },
    });
    await testCli(
      defineCli({
        name: "fixture",
        commands: { x: async () => ({ input: command.input, default: command }) },
      }),
    ).run(["x"]);

    expect(ran).toBe(false);
  });
});

import { z } from "zod";
import { describe, expect, test } from "vitest";

import { defineCli, defineCommand } from "../../index.ts";
import { testCli } from "../../testing.ts";

type Shape = Readonly<Record<string, z.ZodType>>;
type Options = { readonly positional?: readonly string[]; readonly file?: readonly string[] };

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
  const { envelope } = await testCli(app).run(["echo", ...argv]);
  if (envelope === null) throw new Error("Expected a Run Envelope, got text on stdout");
  if (envelope.ok) return envelope.data;
  return envelope.error.code === "INVALID_INPUT" ? envelope.error.issues : envelope.error;
}

describe("an input key that binds to a Reserved name", () => {
  test.each([
    ["dryRun", "--dry-run"],
    ["output", "--output"],
  ])("'%s' is rejected at defineCommand, naming %s", (key, flag) => {
    expect(() => echoCommand({ [key]: z.string() })).toThrow(
      `defineCommand: input key '${key}' binds to ${flag}, a Reserved name`,
    );
  });

  test("rejects every flag starting with 'no-'", () => {
    expect(() => echoCommand({ noCache: z.boolean() })).toThrow(
      "defineCommand: input key 'noCache' binds to --no-cache, a Reserved name",
    );
  });

  test("rejects a --<field>-file flag that is a Reserved name", () => {
    expect(() => echoCommand({ no: z.string() }, { file: ["no"] })).toThrow(
      "defineCommand: cli.file 'no' binds to --no-file, a Reserved name",
    );
  });

  test("leaves a --<field>-file flag that is not a Reserved name", () => {
    expect(() => echoCommand({ body: z.string() }, { file: ["body"] })).not.toThrow();
  });

  test("leaves the name of a feature the framework does not have", async () => {
    expect(await run({ profile: z.string() }, ["--profile", "work"])).toEqual({
      input: { profile: "work" },
    });
  });

  test("is allowed on a positional, which has no flag", async () => {
    const command = echoCommand({ output: z.string() }, { positional: ["output"] });
    const app = defineCli({
      name: "fixture",
      commands: { echo: async () => ({ input: command.input, default: command }) },
    });

    const { envelope } = await testCli(app).run(["echo", "out.txt"]);

    expect(envelope).toMatchObject({ ok: true, data: { input: { output: "out.txt" } } });
  });
});

describe("the alias -h", () => {
  test("is reserved, so an input key cannot take it", () => {
    expect(() =>
      defineCommand({
        description: "Alias h",
        input: { host: z.string() },
        output: z.null(),
        execution: { effect: "read" },
        // @ts-expect-error -- The reserved alias is a type error too.
        cli: { alias: { host: "h" } },
        run: () => null,
      }),
    ).toThrow("defineCommand: alias 'h' of 'host' is reserved for -h");
  });

  test("leaves the capital H to the app", () => {
    expect(() =>
      defineCommand({
        description: "Alias H",
        input: { host: z.string() },
        output: z.null(),
        execution: { effect: "read" },
        cli: { alias: { host: "H" } },
        run: () => null,
      }),
    ).not.toThrow();
  });
});

describe("Framework flags every command has", () => {
  const input = { title: z.string() };

  test.each([
    [["--yes", "--title", "a"]],
    [["--title", "a", "--verbose"]],
    [["--debug", "--title=a", "--yes"]],
    [["--format", "json", "--title", "a"]],
    [["--title", "a", "--format=json"]],
    [["--title", "a", "--yes=false", "--debug=true"]],
  ])("are accepted at any position before '--' in %j", async (argv) => {
    expect(await run(input, argv)).toEqual({ input: { title: "a" } });
  });

  test("are plain arguments after '--'", async () => {
    expect(
      await run({ words: z.array(z.string()) }, ["--", "--yes", "--debug"], {
        positional: ["words"],
      }),
    ).toEqual({ input: { words: ["--yes", "--debug"] } });
  });

  test("are a value when a value-taking flag consumes them", async () => {
    expect(await run(input, ["--title", "--yes"])).toEqual({ input: { title: "--yes" } });
  });

  test("--format accepts only json", async () => {
    expect(await run(input, ["--title", "a", "--format", "yaml"])).toEqual([
      { path: [], kind: "invalid", message: "--format accepts only 'json', got 'yaml'" },
    ]);
  });

  test("take only true or false after '='", async () => {
    expect(await run(input, ["--title", "a", "--verbose=maybe"])).toEqual([
      { path: [], kind: "invalid", message: "--verbose: Expected true or false, got 'maybe'" },
    ]);
  });

  test("have no --no- form", async () => {
    expect(await run(input, ["--title", "a", "--no-yes"])).toEqual([
      { path: [], kind: "unknown_flag", message: "Unknown flag '--no-yes'" },
    ]);
  });
});

describe("a Reserved name the command lacks", () => {
  const input = { title: z.string().optional() };

  test.each([
    [["--dry-run"], "--dry-run does not apply to this command: it has no plan"],
    [
      ["--output", "out.json"],
      "--output does not apply to this command: its output is neither a Resource type nor a Collection",
    ],
    [["--fields=id"], "--fields does not apply to this command: its output is not a Collection"],
    [["--all"], "--all does not apply to this command: its output is not a paginated Collection"],
  ])("%j fails as not_applicable", async (argv, message) => {
    expect(await run(input, argv)).toEqual([{ path: [], kind: "not_applicable", message }]);
  });

  test("consumes the value of a value-taking flag", async () => {
    expect(await run(input, ["--limit", "5", "--title", "a"])).toEqual([
      {
        path: [],
        kind: "not_applicable",
        message: "--limit does not apply to this command: its output is not a paginated Collection",
      },
    ]);
  });
});

describe("--debug", () => {
  const throwing = defineCommand({
    description: "Throw",
    input: { title: z.string().optional() },
    output: z.null(),
    execution: { effect: "read" },
    run: () => {
      throw new Error("token abc123");
    },
  });
  const app = defineCli({
    name: "fixture",
    commands: { boom: async () => ({ input: throwing.input, default: throwing }) },
  });

  test("turns on the thrown message at any position before '--'", async () => {
    const { stderr } = await testCli(app).run(["boom", "--title", "a", "--debug"]);

    expect(stderr).toContain("Error: token abc123");
  });

  test("is a value when a value-taking flag consumes it", async () => {
    const { stderr, envelope } = await testCli(app).run(["boom", "--title", "--debug"]);

    expect(envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(stderr).not.toContain("abc123");
  });
});

describe("a Discovery flag before '--'", () => {
  test("is the Discovery flag even after a value-taking flag", async () => {
    const command = echoCommand({ title: z.string() });
    const app = defineCli({
      name: "fixture",
      commands: { echo: async () => ({ input: command.input, default: command }) },
    });

    const { envelope } = await testCli(app).run(["echo", "--title", "--context"]);

    expect(envelope).toMatchObject({ ok: true, data: { name: "fixture" } });
  });

  test("is a value after '='", async () => {
    expect(await run({ title: z.string() }, ["--title=--context"])).toEqual({
      input: { title: "--context" },
    });
  });
});

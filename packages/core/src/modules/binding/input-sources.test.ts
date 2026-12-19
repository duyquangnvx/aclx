import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { z } from "zod";
import { afterAll, describe, expect, test } from "vitest";

import { defineCli, defineCommand } from "../../index.ts";
import { type TestOptions, testCli } from "../../testing.ts";

const directory = mkdtempSync(join(tmpdir(), "aclx-sources-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function fileWith(name: string, text: string): string {
  const path = join(directory, name);
  writeFileSync(path, text);
  return path;
}

const echo = z.object({ input: z.record(z.string(), z.unknown()) });

const note = defineCommand({
  description: "Echo a note",
  input: {
    title: z.string(),
    body: z.string().optional(),
    summary: z.string().optional(),
    tags: z.array(z.string()).optional(),
    priority: z.number().default(3),
    parent: z.string().nullable().optional(),
  },
  output: echo,
  execution: { effect: "read" },
  cli: { positional: ["title"], file: ["body", "summary"] },
  run: ({ input }) => ({ input }),
});

const app = defineCli({
  name: "fixture",
  commands: { note: async () => ({ input: note.input, default: note }) },
});

async function envelopeOf(argv: readonly string[], options?: TestOptions) {
  const { envelope } = await testCli(app, options).run(["note", ...argv]);
  if (envelope === null || !("runId" in envelope.meta)) {
    throw new Error("Expected a Run Envelope");
  }
  return envelope;
}

async function delivered(argv: readonly string[], options?: TestOptions): Promise<unknown> {
  const envelope = await envelopeOf(argv, options);
  return envelope.ok ? envelope.data : envelope.error;
}

async function issues(argv: readonly string[], options?: TestOptions): Promise<unknown> {
  const envelope = await envelopeOf(argv, options);
  return envelope.ok || envelope.error.code !== "INVALID_INPUT" ? envelope : envelope.error.issues;
}

describe("--input takes an Input document from a path or stdin", () => {
  test("reads the document from a path", async () => {
    const path = fileWith("note.json", JSON.stringify({ title: "Plan", priority: 1 }));

    expect(await delivered(["--input", path])).toEqual({ input: { title: "Plan", priority: 1 } });
  });

  test("reads the document from stdin with '-'", async () => {
    expect(await delivered(["--input", "-"], { stdin: '{"title":"Plan"}' })).toEqual({
      input: { title: "Plan", priority: 3 },
    });
  });

  test("resolves a relative path against the working directory", async () => {
    const path = fileWith("relative.json", JSON.stringify({ title: "Plan" }));

    expect(await delivered(["--input", basename(path)], { cwd: dirname(path) })).toEqual({
      input: { title: "Plan", priority: 3 },
    });
  });

  test("takes inline JSON as a path, never as a document", async () => {
    expect(await issues(["--input", '{"title":"Plan"}'], { cwd: directory })).toEqual([
      {
        path: [],
        kind: "unresolvable",
        message: `--input: Expected a readable file at ${join(directory, '{"title":"Plan"}')} (ENOENT)`,
      },
    ]);
  });

  test("reports text that is not JSON", async () => {
    expect(await issues(["--input", "-"], { stdin: "{" })).toEqual([
      {
        path: [],
        kind: "invalid",
        message: expect.stringMatching(/^--input: Expected JSON text: /v) as unknown,
      },
    ]);
  });

  test("reports a document that is not an object", async () => {
    expect(await issues(["--input", "-"], { stdin: '["Plan"]' })).toEqual([
      { path: [], kind: "invalid", message: "--input: Expected a JSON object, got an array" },
    ]);
  });

  test("reports each unknown field", async () => {
    expect(await issues(["--input", "-"], { stdin: '{"title":"Plan","owner":"me"}' })).toEqual([
      { path: ["owner"], kind: "invalid", message: "--input: Unknown field 'owner'" },
    ]);
  });

  test("fails when given twice", async () => {
    const path = fileWith("twice.json", "{}");

    expect(await issues(["--input", path, "--input", path])).toEqual([
      {
        path: [],
        kind: "source_conflict",
        message: "--input is given more than once; it takes a single Input document",
      },
    ]);
  });

  test("fails without a value", async () => {
    expect(await issues(["Plan", "--input"])).toEqual([
      { path: [], kind: "invalid", message: "--input expects a value" },
    ]);
  });
});

describe("--input merges with argv without overriding it", () => {
  test("merges different fields", async () => {
    expect(await delivered(["Plan", "--input", "-"], { stdin: '{"body":"Steps"}' })).toEqual({
      input: { title: "Plan", body: "Steps", priority: 3 },
    });
  });

  test("fails when the document and argv give one field", async () => {
    expect(
      await issues(["Plan", "--body", "Steps", "--input", "-"], {
        stdin: '{"title":"Other","body":"More"}',
      }),
    ).toEqual([
      {
        path: ["title"],
        kind: "source_conflict",
        message: "--input and argument <title> both give 'title'; give one",
      },
      {
        path: ["body"],
        kind: "source_conflict",
        message: "--input and --body both give 'body'; give one",
      },
    ]);
  });

  test("lets an explicit value beat a default", async () => {
    expect(await delivered(["Plan", "--priority", "1"])).toEqual({
      input: { title: "Plan", priority: 1 },
    });
  });
});

describe("null and empty arrays", () => {
  test("pass through the Input document", async () => {
    expect(
      await delivered(["--input", "-"], { stdin: '{"title":"Plan","parent":null,"tags":[]}' }),
    ).toEqual({ input: { title: "Plan", parent: null, tags: [], priority: 3 } });
  });

  test("have no argv form", async () => {
    expect(await delivered(["Plan", "--parent", "null"])).toEqual({
      input: { title: "Plan", parent: "null", priority: 3 },
    });
  });
});

describe("--<field>-file reads a string field from a file", () => {
  test("reads the file's text unchanged", async () => {
    const path = fileWith("body.md", "# Steps\n\n1. Plan\n");

    expect(await delivered(["Plan", "--body-file", path])).toEqual({
      input: { title: "Plan", body: "# Steps\n\n1. Plan\n", priority: 3 },
    });
  });

  test("reads stdin with '-'", async () => {
    expect(await delivered(["Plan", "--summary-file=-"], { stdin: "Short" })).toEqual({
      input: { title: "Plan", summary: "Short", priority: 3 },
    });
  });

  test("exists only for fields in cli.file", async () => {
    expect(await issues(["Plan", "--tags-file", "tags.txt"])).toEqual([
      { path: [], kind: "unknown_flag", message: "Unknown flag '--tags-file'" },
      { path: [], kind: "invalid", message: "Unexpected argument 'tags.txt'" },
    ]);
  });

  test("conflicts with the field's own flag", async () => {
    const path = fileWith("conflict.md", "Steps");

    expect(await issues(["Plan", "--body", "Steps", "--body-file", path])).toEqual([
      {
        path: ["body"],
        kind: "source_conflict",
        message: "--body and --body-file both give 'body'; give one",
      },
    ]);
  });

  test("conflicts with the Input document", async () => {
    const path = fileWith("document-conflict.md", "Steps");

    expect(
      await issues(["--body-file", path, "--input", "-"], { stdin: '{"title":"Plan","body":"x"}' }),
    ).toEqual([
      {
        path: ["body"],
        kind: "source_conflict",
        message: "--input and --body-file both give 'body'; give one",
      },
    ]);
  });

  test("fails when given twice", async () => {
    const path = fileWith("twice.md", "Steps");

    expect(await issues(["Plan", "--body-file", path, "--body-file", path])).toEqual([
      {
        path: ["body"],
        kind: "source_conflict",
        message: "--body-file is given more than once; it takes a single value",
      },
    ]);
  });

  test("reports a file it cannot read with the field path", async () => {
    const path = join(directory, "missing.md");

    expect(await issues(["Plan", "--body-file", path])).toEqual([
      {
        path: ["body"],
        kind: "unresolvable",
        message: `--body-file: Expected a readable file at ${path} (ENOENT)`,
      },
    ]);
  });
});

describe("cli.file at defineCommand", () => {
  type Shape = Readonly<Record<string, z.ZodType>>;
  type Options = { readonly positional?: readonly string[]; readonly file?: readonly string[] };

  function define(input: Shape, cli: Options) {
    return defineCommand({
      description: "Bind",
      input,
      output: z.null(),
      execution: { effect: "read" },
      cli,
      run: () => null,
    });
  }

  test.each([
    [{ count: z.number() }, ["count"], "defineCommand: cli.file 'count' must name a string field"],
    [{ body: z.string() }, ["nope"], "defineCommand: cli.file 'nope' is not an input key"],
    [{ body: z.string() }, ["body", "body"], "defineCommand: cli.file 'body' is listed twice"],
    [
      { bodyFile: z.string(), body: z.string() },
      ["body"],
      "defineCommand: input keys 'bodyFile' and 'body' both bind to --body-file",
    ],
  ])("rejects %o with cli.file %o", (input, file, message) => {
    expect(() => define(input, { file })).toThrow(message);
  });

  test("rejects a positional, which has no flag", () => {
    expect(() => define({ body: z.string() }, { positional: ["body"], file: ["body"] })).toThrow(
      "defineCommand: cli.file 'body' names a positional, which has no flag",
    );
  });
});

describe("stdin", () => {
  test("fails before reading anything when two arguments claim it", async () => {
    const missing = join(directory, "never-read.md");

    expect(
      await issues(["--input", "-", "--body-file", "-", "--summary-file", missing], {
        stdin: '{"title":"Plan"}',
      }),
    ).toEqual([
      {
        path: [],
        kind: "source_conflict",
        message: "Only one argument may read stdin ('-'), got --input and --body-file",
      },
    ]);
  });

  test("is not read when no argument claims it", async () => {
    expect(await delivered(["-"], { stdin: '{"title":"Plan"}' })).toEqual({
      input: { title: "-", priority: 3 },
    });
  });
});

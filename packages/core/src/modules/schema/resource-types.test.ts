import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { afterEach, describe, expect, test } from "vitest";
import { z } from "zod";

import { collection, content, defineCli, defineCommand, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { gif, jpeg, png } from "./tests/images.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

const made: string[] = [];

afterEach(async () => {
  await Promise.all(made.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "aclx-types-"));
  made.push(dir);
  return dir;
}

async function runIn(cwd: string, command: LoadedCommand, argv: readonly string[] = []) {
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli, { cwd }).run(["cmd", ...argv]);
}

function artifactPath(cwd: string, name: string): string {
  return join(cwd, ".fixture", "artifacts", RUN_ID, name);
}

function returning(output: z.core.$ZodType, value: unknown): LoadedCommand {
  return {
    description: "Return files",
    output,
    execution: { effect: "read" },
    errors: [],
    run: () => value,
  };
}

test("t.image() with an empty list of formats throws where the type is declared", () => {
  // @ts-expect-error -- An empty list is a type error too; the test reaches the runtime check behind it.
  expect(() => t.image({ format: [] })).toThrow(
    new TypeError("t.image() expected at least one format, got an empty list"),
  );
});

describe("a t.image() output", () => {
  test("writes the image with the extension of its format and puts its size in the reference", async () => {
    const cwd = await tempDir();
    const image = png(64, 32);
    const result = await runIn(cwd, returning(z.object({ chart: t.image() }), { chart: image }));
    const path = artifactPath(cwd, "chart.png");

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { chart: { path, mimeType: "image/png", size: image.length, width: 64, height: 32 } },
    });
    expect(new Uint8Array(await readFile(path))).toEqual(image);
  });

  test("accepts a stream and a content.bytes name", async () => {
    const cwd = await tempDir();
    const output = z.object({ a: t.image(), b: t.image() });
    const result = await runIn(
      cwd,
      returning(output, {
        a: Readable.from([gif(3, 4)]),
        b: content.bytes(png(1, 1), { name: "pixel.png" }),
      }),
    );

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        a: { path: artifactPath(cwd, "a.gif"), mimeType: "image/gif", width: 3, height: 4 },
        b: { path: artifactPath(cwd, "pixel.png"), width: 1 },
      },
    });
  });

  test("from a File reference reads its header and leaves the file where it is", async () => {
    const cwd = await tempDir();
    await writeFile(join(cwd, "logo.gif"), gif(9, 8));
    const command = defineCommand({
      description: "Point at a logo",
      output: z.object({ logo: t.image() }),
      execution: { effect: "read" },
      run: async ({ artifacts }) => ({ logo: await artifacts.ref("logo.gif") }),
    });
    const result = await runIn(cwd, command);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { logo: { path: join(cwd, "logo.gif"), mimeType: "image/gif", width: 9, height: 8 } },
    });
    expect(result.artifacts).toEqual([]);
  });

  test("with --output copies a File reference to the caller's path and keeps its size", async () => {
    const cwd = await tempDir();
    await writeFile(join(cwd, "logo.png"), png(12, 6));
    const command = defineCommand({
      description: "Export a logo",
      output: t.image(),
      execution: { effect: "read" },
      run: async ({ artifacts }) => artifacts.ref("logo.png"),
    });
    const result = await runIn(cwd, command, ["--output", "copy.png"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { path: join(cwd, "copy.png"), mimeType: "image/png", width: 12, height: 6 },
    });
    expect(new Uint8Array(await readFile(join(cwd, "copy.png")))).toEqual(png(12, 6));
  });

  test("with a list of formats delivers any of them, and --schema and --help name them all", async () => {
    const cwd = await tempDir();
    const cover = t.image({ format: ["png", "jpeg"] });
    const both = returning(z.object({ a: cover, b: cover }), { a: png(2, 1), b: jpeg(4, 3) });
    const schema = await runIn(cwd, both, ["--schema"]);
    const help = await runIn(cwd, both, ["--help"]);

    expect((await runIn(cwd, both)).envelope).toMatchObject({
      ok: true,
      data: {
        a: { path: artifactPath(cwd, "a.png"), mimeType: "image/png", width: 2, height: 1 },
        b: { path: artifactPath(cwd, "b.jpg"), mimeType: "image/jpeg", width: 4, height: 3 },
      },
    });
    expect(schema.envelope).toMatchObject({
      data: {
        output: {
          data: {
            properties: {
              a: {
                properties: { mimeType: { type: "string", enum: ["image/png", "image/jpeg"] } },
              },
            },
          },
        },
      },
    });
    expect(help.stdout).toContain("  a.mimeType  image/png|image/jpeg\n");
  });

  test.each([
    ["bytes that are not an image", t.image(), new TextEncoder().encode("text")],
    ["an image of another format than the declared one", t.image({ format: "png" }), gif(1, 1)],
    [
      "an image of a format outside the declared list",
      t.image({ format: ["png", "jpeg"] }),
      gif(1, 1),
    ],
  ])("from %s is INTERNAL and writes nothing", async (_, type, value) => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(z.object({ ok: t.file(), bad: type }), { ok: new Uint8Array([1]), bad: value }),
    );

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toBeInstanceOf(TypeError);
    expect(await readdir(cwd)).toEqual([]);
  });
});

const csv = t.defineType({
  name: "csv",
  input: {
    wire: z.string().min(1),
    resolve: async (wire, io) => {
      const opened = await io.open(wire);
      if (!opened.ok) return opened;
      const text = new TextDecoder().decode(await opened.source.bytes());
      if (!text.includes(",")) return { ok: false, message: "Expected comma-separated rows" };
      return {
        ok: true,
        source: {
          rows: text
            .trim()
            .split("\n")
            .map((row) => row.split(",")),
        },
      };
    },
  },
});

const report = t.defineType({
  name: "report",
  output: {
    accepts: (value): value is { readonly title: string } =>
      typeof value === "object" && value !== null && "title" in value,
    reference: z.object({ path: z.string(), title: z.string() }),
    deliver: async (value, io) => {
      const ref = await io.write(new TextEncoder().encode(`# ${value.title}\n`), {
        mimeType: "text/markdown",
      });
      return { path: ref.path, title: value.title };
    },
  },
});

describe("a type made with t.defineType", () => {
  const rows = defineCommand({
    description: "Count rows",
    input: { table: csv },
    output: z.object({ rows: z.array(z.array(z.string())) }),
    execution: { effect: "read" },
    run: ({ input }) => ({ rows: input.table.rows }),
  });

  test("resolves its input the way the built-in ones do", async () => {
    const cwd = await tempDir();
    await writeFile(join(cwd, "t.csv"), "a,b\nc,d\n");
    const result = await runIn(cwd, rows, ["--table", "t.csv"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        rows: [
          ["a", "b"],
          ["c", "d"],
        ],
      },
    });
  });

  test("reports its own resolution failure as unresolvable", async () => {
    const cwd = await tempDir();
    await writeFile(join(cwd, "t.csv"), "no commas");
    const result = await runIn(cwd, rows, ["--table", "t.csv"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            path: ["table"],
            kind: "unresolvable",
            message: "--table: Expected comma-separated rows",
          },
        ],
      },
    });
  });

  test("delivers its output and puts its own reference in data", async () => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(z.object({ summary: report }), { summary: { title: "Q3" } }),
    );
    const path = artifactPath(cwd, "summary.md");

    expect(result.envelope).toMatchObject({ ok: true, data: { summary: { path, title: "Q3" } } });
    expect(await readFile(path, "utf8")).toBe("# Q3\n");
  });

  test("whose deliver returns a value its reference rejects is INTERNAL", async () => {
    const broken = t.defineType({
      name: "broken",
      output: {
        accepts: (value): value is string => typeof value === "string",
        reference: z.object({ path: z.string() }),
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The test needs a deliver that breaks its own contract at runtime.
        deliver: async () => ({ path: 1 }) as unknown as { path: string },
      },
    });
    const cwd = await tempDir();
    const result = await runIn(cwd, returning(z.object({ x: broken }), { x: "x" }));

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
  });
});

const command = (input: Readonly<Record<string, z.core.$ZodType>>, output: z.core.$ZodType) => () =>
  defineCommand({
    description: "Misplace a Resource type",
    input,
    output,
    execution: { effect: "read" },
    run: () => ({}),
  });

describe("defineCommand rejects a Resource type", () => {
  test("in a direction it has no side for", () => {
    expect(command({ table: report }, z.object({}))).toThrow(
      "defineCommand: input field 'table' holds the Resource type 'report', which has no input side",
    );
    expect(command({}, z.object({ table: csv }))).toThrow(
      "defineCommand: output field 'table' holds the Resource type 'csv', which has no output side",
    );
  });

  test.each([
    ["z.record", z.record(z.string(), t.file())],
    ["z.tuple", z.tuple([t.file()])],
    ["z.lazy", z.lazy(() => t.file())],
    [".readonly()", z.readonly(t.file())],
    [
      ".transform()",
      z.pipe(
        t.file(),
        z.transform(() => 1),
      ),
    ],
  ])("inside %s", (_, schema) => {
    expect(command({ doc: schema }, z.object({}))).toThrow(
      "defineCommand: input field 'doc' hides a Resource type in a wrapper other than z.object, z.array, z.union, .optional() or .nullable()",
    );
    expect(command({}, z.object({ doc: schema }))).toThrow(
      "defineCommand: output field 'doc' hides a Resource type in a wrapper other than z.object, z.array, z.union, .optional() or .nullable()",
    );
  });

  test("under the .catchall() of an object", () => {
    const loose = z.object({ id: z.string() }).catchall(z.array(t.file()));
    const problem =
      "holds a Resource type in a .catchall(), where no field is declared for its file. Give each file a field of its own, or put a list of files in one";
    expect(command({ docs: loose }, z.object({}))).toThrow(
      new Error(`defineCommand: input field 'docs' ${problem}`),
    );
    expect(command({}, loose)).toThrow(new Error(`defineCommand: output ${problem}`));
    expect(command({}, z.object({ doc: t.file() }).catchall(z.string()))).not.toThrow();
  });

  test.each<[string, z.ZodObject]>([
    ["a field", z.object({ id: z.string(), cover: t.image() })],
    ["a list below one", z.object({ files: z.object({ pages: z.array(t.file()) }).optional() })],
    ["a wrapper that cannot hold one", z.object({ files: z.record(z.string(), t.file()) })],
    ["an item with a check", z.object({ cover: t.image() }).refine(() => true)],
  ])("in the items of a Collection: %s", (_, item) => {
    expect(command({}, collection(item))).toThrow(
      new Error(
        "defineCommand: the items of the collection() hold a Resource type, and they are plain data. Return one file from a command of its own, or return the list with its files in a z.object output instead of a collection()",
      ),
    );
  });

  test.each<[string, z.core.$ZodType]>([
    ["the whole plan", t.file()],
    ["a field", z.object({ doc: t.file().optional() })],
    ["a wrapper that cannot hold one", z.object({ files: z.record(z.string(), t.file()) })],
  ])("in planOutput: %s", (_, planOutput) => {
    const plan = () =>
      defineCommand({
        description: "Plan a file",
        output: z.null(),
        planOutput,
        execution: { effect: "write", idempotency: "natural" },
        plan: () => ({}),
        run: () => null,
      });
    expect(plan).toThrow(
      new Error(
        "defineCommand: planOutput holds a Resource type, and a plan is plain data. Describe the file instead, such as by its name",
      ),
    );
  });

  test("with a refinement", () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The type of a Resource type has no .refine(); the test reaches it at runtime.
    const refined = (t.file() as unknown as z.ZodType).refine(() => true);
    expect(command({ doc: refined }, z.object({}))).toThrow(
      "defineCommand: input field 'doc' refines the Resource type 'file'; only .optional(), .nullable(), .describe() and .meta() apply to one",
    );
  });
});

const accepted = () => true;

const ON_INPUT =
  "has a check on a schema that holds a Resource type, which would run before its file is opened. Put the check on a part without the file, or in the handler (in plan, if there is one), which returns fail('INVALID_INPUT', { issues }). An .extend() keeps the checks of its schema: to leave them out, spread its .shape in a new z.object";
const ON_OUTPUT =
  "has a check on a schema that holds a Resource type, which would run before its file is written. Put the check on a part without the file, or do it in run. An .extend() keeps the checks of its schema: to leave them out, spread its .shape in a new z.object";

const orderSchema = z
  .object({ from: z.int(), to: z.int() })
  .refine(({ from, to }) => from < to, "Expected from below to");

describe("defineCommand rejects a check on a schema that holds a Resource type", () => {
  test.each<[string, z.core.$ZodType]>([
    ["an object", z.object({ doc: t.file() }).refine(accepted)],
    ["an array", z.array(t.file()).refine((docs) => new Set(docs).size === docs.length)],
    ["a union", z.union([z.string(), t.file()]).refine(accepted)],
    ["an optional one", z.object({ doc: t.file() }).optional().refine(accepted)],
    ["a list that also has a length check", z.array(t.file()).min(1).check(z.refine(accepted))],
    [
      "an object whose check reads only plain fields",
      z.object({ n: z.int(), doc: t.file() }).refine(({ n }) => n > 0),
    ],
    ["a domain schema with a check, extended with a file", orderSchema.extend({ doc: t.file() })],
  ])("on %s", (_, schema) => {
    expect(command({ pair: schema }, z.object({}))).toThrow(
      new Error(`defineCommand: input field 'pair' ${ON_INPUT}`),
    );
    expect(command({}, z.object({ pair: schema }))).toThrow(
      new Error(`defineCommand: output field 'pair' ${ON_OUTPUT}`),
    );
    expect(command({}, schema)).toThrow(new Error(`defineCommand: output ${ON_OUTPUT}`));
  });

  test("but names a wrapper that cannot hold one first", () => {
    const schema = z.record(z.string(), t.file()).refine(accepted);
    expect(command({ docs: schema }, z.object({}))).toThrow(
      "defineCommand: input field 'docs' hides a Resource type in a wrapper other than z.object",
    );
  });
});

describe("defineCommand takes a schema that holds a Resource type", () => {
  test.each<[string, z.core.$ZodType]>([
    [
      "described and titled through .check()",
      z.object({ doc: t.file() }).check(z.describe("An order"), z.meta({ title: "Order" })),
    ],
    [
      "made from the shape of a schema with a check",
      z.object({ ...orderSchema.shape, doc: t.file() }),
    ],
  ])("%s", (_, schema) => {
    expect(command({ pair: schema }, z.object({ pair: schema }))).not.toThrow();
  });
});

describe("a check beside a Resource type", () => {
  const upload = defineCommand({
    description: "Upload an order",
    input: { upload: z.object({ order: orderSchema, docs: z.array(t.file()).min(1).max(2) }) },
    output: z.object({ order: orderSchema, count: z.int() }),
    execution: { effect: "read" },
    run: ({ input }) => ({ order: input.upload.order, count: input.upload.docs.length }),
  });

  async function runUpload(document: unknown) {
    const cwd = await tempDir();
    await writeFile(join(cwd, "a.txt"), "a");
    return (await runIn(cwd, upload, ["--upload", JSON.stringify(document)])).envelope;
  }

  test("on plain fields of its own schema and on the length of a list of files passes what is valid", async () => {
    expect(await runUpload({ order: { from: 1, to: 2 }, docs: ["a.txt"] })).toMatchObject({
      ok: true,
      data: { order: { from: 1, to: 2 }, count: 1 },
    });
  });

  test.each([
    [
      "plain fields of its own schema",
      { order: { from: 2, to: 1 }, docs: ["a.txt"] },
      ["upload", "order"],
    ],
    [
      "a list of files that is too short",
      { order: { from: 1, to: 2 }, docs: [] },
      ["upload", "docs"],
    ],
    [
      "a list of files that is too long",
      { order: { from: 1, to: 2 }, docs: ["a.txt", "a.txt", "a.txt"] },
      ["upload", "docs"],
    ],
  ])("reports %s as INVALID_INPUT", async (_, document, path) => {
    expect(await runUpload(document)).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        issues: [{ path }],
      },
    });
  });

  test("on a list of files in the output still refuses a list that is too short", async () => {
    const cwd = await tempDir();
    const pages = defineCommand({
      description: "Return pages",
      output: z.object({ pages: z.array(t.file()).nonempty() }),
      execution: { effect: "read" },
      run: () => ({ pages: [] }),
    });
    const result = await runIn(cwd, pages);

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toBeInstanceOf(z.ZodError);
  });
});

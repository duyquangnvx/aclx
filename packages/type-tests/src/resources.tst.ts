import {
  collection,
  defineCommand,
  type FileSource,
  type ImageRef,
  type ImageSource,
  page,
  type ResourceType,
  t,
} from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const base = {
  description: "Read files",
  output: z.null(),
  execution: { effect: "read" },
  run: () => null,
} as const;

const csv = t.defineType({
  name: "csv",
  input: {
    wire: z.string(),
    resolve: async () => ({ ok: true, source: { rows: [["a"]] } }),
  },
});

const report = t.defineType({
  name: "report",
  output: {
    accepts: (value): value is string => typeof value === "string",
    reference: z.object({ path: z.string() }),
    deliver: async () => ({ path: "/r" }),
  },
});

describe("the handler of Resource type inputs", () => {
  test("sees Sources, not wire strings", () => {
    defineCommand({
      ...base,
      input: {
        doc: t.file(),
        photo: t.image(),
        logo: t.image({ format: "png" }),
        cover: t.image({ format: ["png", "jpeg"] }),
        table: csv,
      },
      run: ({ input }) => {
        expect(input.doc).type.toBe<FileSource>();
        expect(input.doc).type.not.toBeAssignableTo<string>();
        expect(input.photo).type.toBe<ImageSource>();
        expect(input.photo.mimeType).type.toBe<
          "image/png" | "image/jpeg" | "image/gif" | "image/webp"
        >();
        expect(input.logo.mimeType).type.toBe<"image/png">();
        expect(input.cover).type.toBe<ImageSource<"image/png" | "image/jpeg">>();
        expect(input.table.rows).type.toBe<string[][]>();
        return null;
      },
    });
  });

  test("sees them through optional, nullable, arrays and objects", () => {
    defineCommand({
      ...base,
      input: {
        doc: t.file().optional(),
        pages: z.array(t.image()),
        extra: z.object({ cover: t.file().nullable() }),
      },
      run: ({ input }) => {
        expect(input.doc).type.toBe<FileSource | undefined>();
        expect(input.pages).type.toBe<ImageSource[]>();
        expect(input.extra.cover).type.toBe<FileSource | null>();
        return null;
      },
    });
  });
});

describe("a Resource type placed in a direction it does not support", () => {
  test("is a type error in input", () => {
    expect(defineCommand).type.not.toBeCallableWith({ ...base, input: { summary: report } });
    expect(defineCommand).type.toBeCallableWith({ ...base, input: { table: csv } });
    expect(defineCommand({ ...base, input: { summary: report } })).type.toRaiseError(
      "aclx: a Resource type in input has no input side",
    );
  });

  test("is a type error in output", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      output: z.object({ table: csv.optional() }),
      run: () => ({}),
    });
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      output: z.object({ summary: report }),
      run: () => ({ summary: "text" }),
    });
  });
});

describe("a Resource type where only plain data goes", () => {
  const item = z.object({ id: z.string(), cover: t.image().optional() });
  const listing = {
    description: "List shows",
    execution: { effect: "read" },
  } as const;

  test("is a type error in the items of a Collection, before what the handler returns", () => {
    expect(
      defineCommand({ ...listing, output: collection(item), run: () => page([]) }),
    ).type.toRaiseError(
      "The items of a collection() are plain data: return one file from a command of its own, or return the list with its files in a z.object output",
    );
    expect(
      defineCommand({
        ...listing,
        output: collection(item, { pagination: { defaultLimit: 1, maxLimit: 2 } }),
        run: () => page([{ id: "1", cover: new Uint8Array() }]),
      }),
    ).type.toRaiseError(
      "The items of a collection() are plain data: return one file from a command of its own, or return the list with its files in a z.object output",
      "Type 'Uint8Array<ArrayBuffer>' is not assignable to type 'string'",
    );
  });

  test("may be in a list that a z.object output holds", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...listing,
      output: z.object({ shows: z.array(item) }),
      run: () => ({ shows: [{ id: "1", cover: new Uint8Array() }] }),
    });
  });

  test("is a type error in planOutput", () => {
    expect(
      defineCommand({
        ...base,
        execution: { effect: "write", idempotency: "natural" },
        planOutput: z.object({ doc: t.file() }),
        plan: () => ({ doc: "doc.pdf" }),
      }),
    ).type.toRaiseError(
      "A plan is plain data: describe the file instead of declaring a Resource type, such as by its name",
    );
  });
});

describe("the formats of t.image()", () => {
  test("are one format or a list of at least one", () => {
    const covers = ["png", "jpeg"] as const;

    expect(t.image).type.toBeCallableWith({ format: ["png"] });
    expect(t.image).type.toBeCallableWith({ format: covers });
    expect(t.image).type.not.toBeCallableWith({ format: [] });
    expect(t.image).type.not.toBeCallableWith({ format: ["png", "bmp"] });
  });
});

describe("a t.image() output", () => {
  test("takes the same Content as a t.file() output", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      output: z.object({ chart: t.image() }),
      run: () => ({ chart: new Uint8Array() }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      output: z.object({ chart: t.image() }),
      run: () => ({ chart: "chart.png" }),
    });
  });

  test("has a reference with its size and a literal media type", () => {
    expect<ImageRef<"image/png">>().type.toBe<{
      readonly path: ImageRef["path"];
      readonly mimeType: "image/png";
      readonly size: number;
      readonly width: number;
      readonly height: number;
    }>();
  });
});

describe("a Resource type's chain", () => {
  test("allows only .optional(), .nullable(), .describe() and .meta()", () => {
    const file: ResourceType<FileSource, unknown, unknown> = t.file();
    expect(file).type.toHaveProperty("optional");
    expect(file).type.toHaveProperty("nullable");
    expect(file).type.toHaveProperty("describe");
    expect(file).type.toHaveProperty("meta");
    expect(file).type.not.toHaveProperty("refine");
    expect(file).type.not.toHaveProperty("transform");
    expect(file).type.not.toHaveProperty("pipe");
    expect(file).type.not.toHaveProperty("default");
  });
});

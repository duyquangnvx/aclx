import { Readable } from "node:stream";
import { ReadableStream } from "node:stream/web";

import { type Artifacts, content, defineCommand, type FileRef, t } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const bytes = new Uint8Array([1, 2, 3]);

function returning<O extends z.ZodType>(output: O) {
  return <R>(value: R) => ({
    description: "Return files",
    output,
    execution: { effect: "read" } as const,
    run: () => value,
  });
}

describe("a t.file() output", () => {
  const file = returning(z.object({ report: t.file() }));

  test("accepts bytes, Node and web streams, a FileRef and content values", () => {
    expect(defineCommand).type.toBeCallableWith(file({ report: bytes }));
    expect(defineCommand).type.toBeCallableWith(file({ report: Readable.from([]) }));
    expect(defineCommand).type.toBeCallableWith(file({ report: new ReadableStream<Uint8Array>() }));
    expect(defineCommand).type.toBeCallableWith(file({ report: content.base64("AAEC") }));
    expect(defineCommand).type.toBeCallableWith(
      file({ report: content.bytes(bytes, { name: "report.bin" }) }),
    );
    expect(defineCommand).type.toBeCallableWith({
      description: "Point at a file",
      output: z.object({ report: t.file() }),
      execution: { effect: "read" },
      run: async ({ artifacts }: { readonly artifacts: Artifacts }) => ({
        report: await artifacts.ref("report.txt"),
      }),
    });
  });

  test("rejects a raw string, base64 or not", () => {
    expect(defineCommand).type.not.toBeCallableWith(file({ report: "AAEC" }));
  });

  test("nests in objects, arrays, optional, nullable and unions", () => {
    const nested = returning(
      z.object({
        pages: z.array(t.file()),
        meta: z.object({ cover: t.file().nullable(), back: t.file().optional() }),
        either: z.union([z.string(), t.file()]),
        count: z.number(),
      }),
    );
    expect(defineCommand).type.toBeCallableWith(
      nested({ pages: [bytes], meta: { cover: null }, either: "inline", count: 1 }),
    );
    expect(defineCommand).type.toBeCallableWith(
      nested({ pages: [], meta: { cover: bytes, back: bytes }, either: bytes, count: 1 }),
    );
    expect(defineCommand).type.not.toBeCallableWith(
      nested({ pages: ["x"], meta: { cover: null }, either: "inline", count: 1 }),
    );
  });

  test("hidden in any other wrapper is a type error", () => {
    expect(defineCommand).type.not.toBeCallableWith(
      returning(z.record(z.string(), t.file()))({ a: bytes }),
    );
    expect(defineCommand).type.not.toBeCallableWith(returning(z.tuple([t.file()]))([bytes]));
    expect(defineCommand).type.not.toBeCallableWith(
      returning(z.object({ a: t.file() }).readonly())({ a: bytes }),
    );
  });

  test("keeps its marker through .describe() and .meta()", () => {
    const described = returning(z.object({ a: t.file().describe("A file").meta({ id: "a" }) }));
    expect(defineCommand).type.toBeCallableWith(described({ a: bytes }));
    expect(defineCommand).type.not.toBeCallableWith(described({ a: "AAEC" }));
  });
});

describe("Artifact names", () => {
  test("reject unsafe literals on t.file and content", () => {
    expect(t.file).type.toBeCallableWith({ name: "report.txt" });
    expect(t.file).type.not.toBeCallableWith({ name: "../report.txt" });
    expect(t.file).type.not.toBeCallableWith({ name: "a/b.txt" });
    expect(t.file).type.not.toBeCallableWith({ name: "a\\b.txt" });
    expect(t.file).type.not.toBeCallableWith({ name: ".hidden" });
    expect(content.bytes).type.toBeCallableWith(bytes, { name: "2026-01.csv" });
    expect(content.bytes).type.not.toBeCallableWith(bytes, { name: "../x" });
    expect(content.base64).type.not.toBeCallableWith("AAEC", { name: ".env" });
  });

  test("reject literals that Windows refuses", () => {
    expect(t.file).type.not.toBeCallableWith({ name: "a:b.txt" });
    expect(t.file).type.not.toBeCallableWith({ name: "why?.txt" });
    expect(t.file).type.not.toBeCallableWith({ name: "notes." });
    expect(t.file).type.not.toBeCallableWith({ name: "notes " });
    expect(t.file).type.not.toBeCallableWith({ name: "CON" });
    expect(t.file).type.not.toBeCallableWith({ name: "nul.tar.gz" });
    expect(content.bytes).type.not.toBeCallableWith(bytes, { name: "Com1.log" });
    expect(content.bytes).type.not.toBeCallableWith(bytes, { name: "lpt\u00b2" });
    expect(t.file({ name: "aux.txt" })).type.toRaiseError(
      "An Artifact name must not be CON, PRN, AUX, NUL, COM1 to COM9 or LPT1 to LPT9, with or without an extension: Windows reserves them",
    );
  });

  test("accept literals that only resemble them, and names built at runtime", () => {
    expect(t.file).type.toBeCallableWith({ name: "console.log" });
    expect(t.file).type.toBeCallableWith({ name: "COM10" });
    expect(t.file).type.toBeCallableWith({ name: "CON-episode_ferry.vtt" });
    expect(content.bytes).type.toBeCallableWith(bytes, { name: "x".repeat(3) });
    expect(content.bytes).type.toBeCallableWith(bytes, {
      name: `episode-${"x".repeat(3)}.vtt` as const,
    });
  });
});

describe("FileRef", () => {
  test("has a branded path that only the framework issues", () => {
    expect<FileRef>().type.not.toBeAssignableFrom({
      path: "/tmp/x",
      mimeType: "text/plain",
      size: 1,
    });
    expect<Artifacts["ref"]>().type.toBe<(path: string) => Promise<FileRef>>();
  });
});

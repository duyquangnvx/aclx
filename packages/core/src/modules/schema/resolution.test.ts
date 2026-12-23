import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { platform, tmpdir, userInfo } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, test } from "vitest";
import { z } from "zod";

import { type Cli, defineCli, defineCommand, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { type TestOptions, testCli } from "../../testing.ts";
import { gif, jpeg, png, webpExtended, webpLossless, webpLossy } from "./tests/images.ts";

const directory = mkdtempSync(join(tmpdir(), "aclx-resolution-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function fileWith(name: string, data: string | Uint8Array): string {
  const path = join(directory, name);
  writeFileSync(path, data);
  return path;
}

const echo = z.object({ seen: z.unknown() });

async function runCommand(
  command: LoadedCommand,
  argv: readonly string[],
  options: TestOptions = {},
) {
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli, options).run(["cmd", ...argv]);
}

async function outcome(command: LoadedCommand, argv: readonly string[], options?: TestOptions) {
  const { envelope } = await runCommand(command, argv, options);
  if (envelope === null || !("runId" in envelope.meta)) throw new Error("Expected a Run Envelope");
  if (envelope.ok) return envelope.data;
  return envelope.error.code === "INVALID_INPUT" ? envelope.error.issues : envelope.error;
}

const readDoc = defineCommand({
  description: "Read a document",
  input: { doc: t.file() },
  output: echo,
  execution: { effect: "read" },
  run: async ({ input }) => ({
    seen: { path: input.doc.path, mimeType: input.doc.mimeType, text: await input.doc.text() },
  }),
});

describe("a t.file() input", () => {
  test("gives the handler a Source for the path, its media type from the extension", async () => {
    const path = fileWith("notes.md", "# Notes\n");

    expect(await outcome(readDoc, ["--doc", path])).toEqual({
      seen: { path, mimeType: "text/markdown", text: "# Notes\n" },
    });
  });

  test("that names no file is INVALID_INPUT kind unresolvable with the field path", async () => {
    const path = join(directory, "absent.md");

    expect(await outcome(readDoc, ["--doc", path])).toEqual([
      {
        path: ["doc"],
        kind: "unresolvable",
        message: `--doc: Expected a readable file at ${path} (ENOENT)`,
      },
    ]);
  });

  test("that names a directory is unresolvable", async () => {
    expect(await outcome(readDoc, ["--doc", directory])).toEqual([
      {
        path: ["doc"],
        kind: "unresolvable",
        message: `--doc: Expected a readable file at ${directory} (EISDIR)`,
      },
    ]);
  });

  test("resolves a relative path against the working directory", async () => {
    fileWith("relative.txt", "near");

    expect(await outcome(readDoc, ["--doc", "relative.txt"], { cwd: directory })).toEqual({
      seen: { path: join(directory, "relative.txt"), mimeType: "text/plain", text: "near" },
    });
  });

  test("takes application/octet-stream for an extension outside the table", async () => {
    const path = fileWith("blob.xyz", "?");

    expect(await outcome(readDoc, ["--doc", path])).toMatchObject({
      seen: { mimeType: "application/octet-stream" },
    });
  });

  test("rejects an empty path in the pure parse", async () => {
    expect(await outcome(readDoc, ["--doc", ""])).toMatchObject([
      { path: ["doc"], kind: "invalid" },
    ]);
  });

  test("reads nothing until the handler asks", async () => {
    const path = fileWith("lazy.txt", "before");
    const lazy = defineCommand({
      description: "Read late",
      input: { doc: t.file() },
      output: echo,
      execution: { effect: "read" },
      run: async ({ input }) => {
        writeFileSync(path, "after");
        return { seen: await input.doc.text() };
      },
    });

    expect(await outcome(lazy, ["--doc", path])).toEqual({ seen: "after" });
  });
});

const withNote = defineCommand({
  description: "Read a document and a note",
  input: { doc: t.file().optional(), note: z.string().optional() },
  output: echo,
  execution: { effect: "read" },
  cli: { file: ["note"] },
  run: async ({ input }) => ({
    seen: input.doc === undefined ? null : { path: input.doc.path, text: await input.doc.text() },
  }),
});

describe("a t.file() input given '-'", () => {
  test("reads stdin, with no path and application/octet-stream", async () => {
    expect(await outcome(readDoc, ["--doc", "-"], { stdin: "piped" })).toEqual({
      seen: { path: null, mimeType: "application/octet-stream", text: "piped" },
    });
  });

  test("claims stdin with the other claimants, failing before anything is read", async () => {
    expect(await outcome(withNote, ["--doc", "-", "--note-file", "-"])).toEqual([
      {
        path: [],
        kind: "source_conflict",
        message: "Only one argument may read stdin ('-'), got --doc and --note-file",
      },
    ]);
  });

  test("inside an Input document from a path reads stdin", async () => {
    const path = fileWith("doc-stdin.json", JSON.stringify({ doc: "-" }));

    expect(await outcome(withNote, ["--input", path], { stdin: "piped" })).toEqual({
      seen: { path: null, text: "piped" },
    });
  });

  test("inside an Input document from stdin is a second claimant", async () => {
    expect(await outcome(withNote, ["--input", "-"], { stdin: '{"doc":"-"}' })).toEqual([
      {
        path: [],
        kind: "source_conflict",
        message: "Only one argument may read stdin ('-'), got --input and --doc",
      },
    ]);
  });
});

describe("Resource types nested in the input", () => {
  const many = defineCommand({
    description: "Read many",
    input: {
      docs: z.array(t.file()),
      extra: z.object({ cover: t.file().nullable() }).optional(),
    },
    output: echo,
    execution: { effect: "read" },
    run: async ({ input }) => ({
      seen: {
        docs: await Promise.all(input.docs.map(async (doc) => doc.text())),
        cover: (await input.extra?.cover?.text()) ?? null,
      },
    }),
  });

  test("resolve in arrays, objects and wrappers", async () => {
    const a = fileWith("a.txt", "A");
    const b = fileWith("b.txt", "B");
    const document = fileWith("nested.json", JSON.stringify({ extra: { cover: a } }));

    expect(await outcome(many, ["--docs", a, "--docs", b, "--input", document])).toEqual({
      seen: { docs: ["A", "B"], cover: "A" },
    });
  });

  test("report each unresolvable one at its own path", async () => {
    const a = fileWith("a.txt", "A");
    const missing = join(directory, "missing.txt");
    const document = fileWith("nested-missing.json", JSON.stringify({ extra: { cover: missing } }));

    expect(await outcome(many, ["--docs", a, "--docs", missing, "--input", document])).toEqual([
      {
        path: ["docs", 1],
        kind: "unresolvable",
        message: `--docs at docs.1: Expected a readable file at ${missing} (ENOENT)`,
      },
      {
        path: ["extra", "cover"],
        kind: "unresolvable",
        message: `--extra at extra.cover: Expected a readable file at ${missing} (ENOENT)`,
      },
    ]);
  });

  test("in an array given '-' twice claim stdin twice", async () => {
    expect(await outcome(many, ["--docs", "-", "--docs", "-"])).toEqual([
      {
        path: [],
        kind: "source_conflict",
        message: "Only one argument may read stdin ('-'), got --docs and --docs",
      },
    ]);
  });
});

const readImage = defineCommand({
  description: "Read an image",
  input: { photo: t.image() },
  output: echo,
  execution: { effect: "read" },
  run: ({ input }) => ({
    seen: {
      path: input.photo.path,
      mimeType: input.photo.mimeType,
      width: input.photo.width,
      height: input.photo.height,
    },
  }),
});

describe("a t.image() input", () => {
  test.each([
    ["PNG", "photo.png", png(640, 480), "image/png", 640, 480],
    ["GIF", "photo.gif", gif(320, 200), "image/gif", 320, 200],
    [
      "JPEG after a large APP1 segment",
      "photo.jpg",
      jpeg(1024, 768, 60_000),
      "image/jpeg",
      1024,
      768,
    ],
    ["lossy WebP", "photo.webp", webpLossy(300, 150), "image/webp", 300, 150],
    ["lossless WebP", "lossless.webp", webpLossless(17, 9), "image/webp", 17, 9],
    ["extended WebP", "extended.webp", webpExtended(4000, 3000), "image/webp", 4000, 3000],
  ])(
    "reads a %s's media type and size from its header",
    async (_, name, data, mimeType, width, height) => {
      const path = fileWith(name, data);

      expect(await outcome(readImage, ["--photo", path])).toEqual({
        seen: { path, mimeType, width, height },
      });
    },
  );

  test("takes its media type from the bytes, not the extension", async () => {
    const path = fileWith("misnamed.png", gif(2, 3));

    expect(await outcome(readImage, ["--photo", path])).toMatchObject({
      seen: { mimeType: "image/gif" },
    });
  });

  test("that is not PNG, JPEG, GIF or WebP is unresolvable", async () => {
    const path = fileWith("fake.png", "not an image");

    expect(await outcome(readImage, ["--photo", path])).toEqual([
      {
        path: ["photo"],
        kind: "unresolvable",
        message: `--photo: Expected a PNG, JPEG, GIF or WebP image at ${path}`,
      },
    ]);
  });

  test("of another format than the declared one is unresolvable", async () => {
    const path = fileWith("other.gif", gif(1, 1));
    const pngOnly = defineCommand({
      description: "Read a PNG",
      input: { photo: t.image({ format: "png" }) },
      output: echo,
      execution: { effect: "read" },
      run: () => ({ seen: null }),
    });

    expect(await outcome(pngOnly, ["--photo", path])).toEqual([
      {
        path: ["photo"],
        kind: "unresolvable",
        message: `--photo: Expected a PNG image at ${path}, got GIF`,
      },
    ]);
  });

  test("of a format outside the declared list is INVALID_INPUT before the handler runs", async () => {
    const cover = fileWith("cover.gif", gif(1, 1));
    const text = fileWith("cover.txt", "not an image");
    const upload = defineCommand({
      description: "Upload a cover",
      input: { cover: t.image({ format: ["png", "jpeg"] }) },
      output: echo,
      execution: { effect: "read" },
      run: ({ input }) => ({ seen: input.cover.mimeType }),
    });
    const { envelope } = await runCommand(upload, ["--cover", cover]);

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        outcome: "not_started",
        issues: [
          {
            path: ["cover"],
            kind: "unresolvable",
            message: `--cover: Expected a PNG or JPEG image at ${cover}, got GIF`,
          },
        ],
      },
    });
    expect(await outcome(upload, ["--cover", text])).toMatchObject([
      { message: `--cover: Expected a PNG or JPEG image at ${text}` },
    ]);
    expect(await outcome(upload, ["--cover", fileWith("cover.png", png(1, 1))])).toEqual({
      seen: "image/png",
    });
    expect(await outcome(upload, ["--cover", fileWith("cover.jpg", jpeg(1, 1))])).toEqual({
      seen: "image/jpeg",
    });
  });

  test("from stdin is checked the same way, and its bytes stay readable", async () => {
    const image = png(5, 7);
    const bytesOf = defineCommand({
      description: "Read an image's bytes",
      input: { photo: t.image() },
      output: echo,
      execution: { effect: "read" },
      run: async ({ input }) => ({
        seen: { width: input.photo.width, size: (await input.photo.bytes()).length },
      }),
    });

    expect(await outcome(bytesOf, ["--photo", "-"], { stdin: image })).toEqual({
      seen: { width: 5, size: image.length },
    });
    expect(await outcome(readImage, ["--photo", "-"], { stdin: "text" })).toEqual([
      {
        path: ["photo"],
        kind: "unresolvable",
        message: "--photo: Expected a PNG, JPEG, GIF or WebP image on stdin",
      },
    ]);
  });
});

const MAY_READ_ANY_FILE = platform() === "win32" || userInfo().uid === 0;

describe.skipIf(MAY_READ_ANY_FILE)("a file the process may not read", () => {
  const verbatim = t.defineType({
    name: "verbatim",
    input: { wire: z.string(), resolve: async (wire, io) => io.open(wire) },
  });

  test.each([
    ["t.file()", "locked-file.png", { doc: t.file() }],
    ["t.image()", "locked-image.png", { doc: t.image() }],
    ["a Resource type of the app", "locked-own.png", { doc: verbatim }],
  ])(
    "is unresolvable as %s input, before the Dependencies and the handler",
    async (_, name, input) => {
      const path = fileWith(name, png(1, 1));
      chmodSync(path, 0o000);
      const events: string[] = [];
      const command: LoadedCommand = {
        description: "Read a locked file",
        input,
        output: echo,
        execution: { effect: "write", idempotency: "none" },
        errors: [],
        run: () => {
          events.push("run");
          return { seen: null };
        },
      };
      const factory = () => {
        events.push("deps");
        return {};
      };
      const cli: Cli = {
        name: "fixture",
        commands: { cmd: async () => ({ input: command.input, default: command }) },
        deps: { load: async () => ({ default: factory }) },
      };

      const { exitCode, envelope } = await testCli(cli).run(["cmd", "--doc", path]);

      expect(exitCode).toBe(2);
      expect(envelope).toMatchObject({
        ok: false,
        error: {
          code: "INVALID_INPUT",
          outcome: "not_started",
          recovery: { strategy: "correct_input" },
          issues: [
            {
              path: ["doc"],
              kind: "unresolvable",
              message: `--doc: Expected a readable file at ${path} (EACCES)`,
            },
          ],
        },
      });
      expect(events).toEqual([]);
    },
  );
});

import { Buffer } from "node:buffer";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { platform } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { ReadableStream } from "node:stream/web";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { content, defineCli, defineCommand, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const OCTET = "application/octet-stream";

async function runIn(cwd: string, command: LoadedCommand, argv: readonly string[] = []) {
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli, { cwd }).run(["cmd", ...argv]);
}

describe("returned bytes", () => {
  test("become an Artifact in the Workspace and a File reference in data", async () => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      defineCommand({
        description: "Write a report",
        output: z.object({ report: t.file({ mimeType: "text/plain" }) }),
        execution: { effect: "read" },
        run: () => ({ report: new TextEncoder().encode("hello") }),
      }),
    );

    const path = join(cwd, ".fixture", "artifacts", RUN_ID, "report.txt");
    expect(result.envelope).toEqual({
      ok: true,
      data: { report: { path, mimeType: "text/plain", size: 5 } },
      meta: { runId: RUN_ID, durationMs: 0, warnings: [] },
    });
    expect(result.exitCode).toBe(0);
    expect(await readFile(path, "utf8")).toBe("hello");
    expect(await readFile(join(cwd, ".fixture", ".gitignore"), "utf8")).toBe("*\n");
  });
});

function returning(output: z.core.$ZodType, value: unknown): LoadedCommand {
  return {
    description: "Return files",
    output,
    execution: { effect: "read" },
    errors: [],
    run: () => value,
  };
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("the Workspace directory", () => {
  test("keeps its own temporary directory only while the Run writes, and other Runs' ones always", async () => {
    const cwd = await tempDir();
    const otherRun = join(cwd, ".fixture", "tmp", "other-run");
    await mkdir(otherRun, { recursive: true });
    const result = await runIn(cwd, returning(z.object({ log: t.file() }), { log: bytes("x") }));

    expect(result.artifacts).toEqual([
      { path: join(cwd, ".fixture", "artifacts", RUN_ID, "log.bin"), mimeType: OCTET, size: 1 },
    ]);
    expect(await readdir(join(cwd, ".fixture", "tmp"))).toEqual(["other-run"]);
  });

  test("is not created by a Run without Artifacts or by a Discovery flag", async () => {
    const cwd = await tempDir();
    await runIn(cwd, returning(z.object({ count: z.number() }), { count: 1 }));
    await runIn(cwd, returning(z.object({ log: t.file().optional() }), {}));
    const cli = defineCli({ name: "fixture", commands: {} });
    await testCli(cli, { cwd }).run(["--context"]);

    expect(await readdir(cwd)).toEqual([]);
  });

  test("sits at <BIN>_WORKSPACE, resolved against the working directory, when it is set", async () => {
    const cwd = await tempDir();
    await mkdir(join(cwd, ".git"));
    const cli = defineCli({
      name: "my-tool",
      commands: {
        cmd: async () => {
          const command = returning(z.object({ log: t.file() }), { log: bytes("x") });
          return { input: command.input, default: command };
        },
      },
    });
    const result = await testCli(cli, { cwd, env: { MY_TOOL_WORKSPACE: "elsewhere" } }).run([
      "cmd",
    ]);

    expect(result.artifacts.map((ref) => ref.path)).toEqual([
      join(cwd, "elsewhere", ".my-tool", "artifacts", RUN_ID, "log.bin"),
    ]);
  });

  test.each([
    ["directory", async (dir: string) => mkdir(join(dir, ".git"))],
    [
      "file",
      async (dir: string) => writeFile(join(dir, ".git"), "gitdir: ../main/.git/worktrees/x\n"),
    ],
  ])("sits at the git root found by a .git %s above the working directory", async (_kind, mark) => {
    const root = await tempDir();
    await mark(root);
    const cwd = join(root, "packages", "app");
    await mkdir(cwd, { recursive: true });
    const result = await runIn(cwd, returning(z.object({ log: t.file() }), { log: bytes("x") }));

    expect(result.artifacts.map((ref) => ref.path)).toEqual([
      join(root, ".fixture", "artifacts", RUN_ID, "log.bin"),
    ]);
    expect(await readdir(cwd)).toEqual([]);
  });
});

function artifactPath(cwd: string, name: string): string {
  return join(cwd, ".fixture", "artifacts", RUN_ID, name);
}

describe("returned Content", () => {
  test("may be a Node stream or a web stream, piped to the Artifact", async () => {
    const cwd = await tempDir();
    const web = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(bytes("web "));
        controller.enqueue(bytes("stream"));
        controller.close();
      },
    });
    const result = await runIn(
      cwd,
      returning(z.object({ node: t.file(), web: t.file() }), {
        node: Readable.from([Buffer.from("node "), Buffer.from("stream")]),
        web,
      }),
    );

    expect(result.exitCode).toBe(0);
    expect(await readFile(artifactPath(cwd, "node.bin"), "utf8")).toBe("node stream");
    expect(await readFile(artifactPath(cwd, "web.bin"), "utf8")).toBe("web stream");
  });

  test("from a stream that fails is INTERNAL and leaves no temporary file", async () => {
    const cwd = await tempDir();
    const failing = new Readable({
      read() {
        this.destroy(new Error("upstream closed"));
      },
    });
    const result = await runIn(cwd, returning(z.object({ log: t.file() }), { log: failing }));

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.exitCode).toBe(5);
    expect(await readdir(join(cwd, ".fixture", "tmp"))).toEqual([]);
  });

  test("may be explicit base64 text whose media type names the extension", async () => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(z.object({ chart: t.file() }), {
        chart: content.base64(Buffer.from("png bytes").toString("base64"), {
          mimeType: "image/png",
        }),
      }),
    );

    const path = artifactPath(cwd, "chart.png");
    expect(result.envelope).toMatchObject({
      ok: true,
      data: { chart: { path, mimeType: "image/png", size: 9 } },
    });
    expect(await readFile(path, "utf8")).toBe("png bytes");
  });

  test("as base64 text that does not decode is INTERNAL", async () => {
    const cwd = await tempDir();
    const command = defineCommand({
      description: "Return a chart",
      output: z.object({ chart: t.file() }),
      execution: { effect: "read" },
      run: () => ({ chart: content.base64("not base64!") }),
    });
    const result = await runIn(cwd, command);

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(await readdir(cwd)).toEqual([]);
  });

  test("may be a File reference from artifacts.ref, which stays where it is", async () => {
    const cwd = await tempDir();
    await writeFile(join(cwd, "notes.md"), "# Notes\n");
    const command = defineCommand({
      description: "Point at notes",
      output: z.object({ notes: t.file() }),
      execution: { effect: "read" },
      run: async ({ artifacts }) => ({ notes: await artifacts.ref("notes.md") }),
    });
    const result = await runIn(cwd, command);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { notes: { path: join(cwd, "notes.md"), mimeType: "text/markdown", size: 8 } },
    });
    expect(result.artifacts).toEqual([]);
    expect(await readdir(cwd)).toEqual(["notes.md"]);
  });

  test("from artifacts.ref on a missing file is INTERNAL", async () => {
    const cwd = await tempDir();
    const command = defineCommand({
      description: "Point at notes",
      output: z.object({ notes: t.file() }),
      execution: { effect: "read" },
      run: async ({ artifacts }) => ({ notes: await artifacts.ref("missing.md") }),
    });
    const result = await runIn(cwd, command);

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toEqual(
      new Error(`artifacts.ref() expected a file at ${join(cwd, "missing.md")}`),
    );
  });

  test("that is a plain string is an output mismatch, INTERNAL", async () => {
    const cwd = await tempDir();
    const result = await runIn(cwd, returning(z.object({ log: t.file() }), { log: "aGVsbG8=" }));

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(await readdir(cwd)).toEqual([]);
  });
});

const FORBIDDEN = 'without / \\ : * ? " < > | or control characters';

describe("an Artifact's name", () => {
  test("is the field path plus the extension of the declared media type, through arrays, objects, optional and nullable", async () => {
    const cwd = await tempDir();
    const png = t.file({ mimeType: "image/png" });
    const output = z.object({
      images: z.array(png),
      result: z.object({ preview: png.nullable(), thumb: png.optional() }),
    });
    const result = await runIn(
      cwd,
      returning(output, { images: [bytes("a"), bytes("b")], result: { preview: bytes("c") } }),
    );

    expect(result.artifacts.map((ref) => ref.path)).toEqual(
      ["images-0.png", "images-1.png", "result-preview.png"].map((name) => artifactPath(cwd, name)),
    );
  });

  test("is the type's own name when it declares one", async () => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(z.object({ log: t.file({ name: "build.log" }) }), { log: bytes("x") }),
    );

    expect(result.artifacts.map((ref) => ref.path)).toEqual([artifactPath(cwd, "build.log")]);
  });

  test("is the name given to content.bytes over the type's own", async () => {
    const cwd = await tempDir();
    const command = defineCommand({
      description: "Export",
      output: z.object({ data: t.file({ name: "export.csv", mimeType: "text/csv" }) }),
      execution: { effect: "read" },
      run: () => ({ data: content.bytes(bytes("a,b\n"), { name: "2026-01.csv" }) }),
    });
    const result = await runIn(cwd, command);

    expect(result.artifacts).toEqual([
      { path: artifactPath(cwd, "2026-01.csv"), mimeType: "text/csv", size: 4 },
    ]);
  });

  test("is the Command path when the whole output is one Resource type", async () => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(t.file({ mimeType: "application/pdf" }), bytes("%PDF")),
    );

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { path: artifactPath(cwd, "cmd.pdf"), mimeType: "application/pdf", size: 4 },
    });
  });

  test("has no extension for a media type outside the table", async () => {
    const cwd = await tempDir();
    const output = z.object({ model: t.file({ mimeType: "model/gltf-binary" }) });
    const result = await runIn(cwd, returning(output, { model: bytes("x") }));

    expect(result.artifacts.map((ref) => ref.path)).toEqual([artifactPath(cwd, "model")]);
  });

  test("used twice in one Run fails it as INTERNAL", async () => {
    const cwd = await tempDir();
    const log = t.file({ name: "out.txt" });
    const result = await runIn(
      cwd,
      returning(z.object({ a: log, b: log }), { a: bytes("a"), b: bytes("b") }),
    );

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toEqual(
      new Error("Two outputs name the same Artifact 'out.txt'; give each a distinct name"),
    );
    expect(await readdir(cwd)).toEqual([]);
  });

  test.each([
    ["", "that is not empty"],
    [".hidden", "that does not start with a ."],
    ["../escape.txt", "that does not start with a ."],
    ["a..b.txt", "without .."],
    ["a/b.txt", FORBIDDEN],
    ["a\\b.txt", FORBIDDEN],
    ["c:stream", FORBIDDEN],
    ['what?*<>|".', FORBIDDEN],
    ["a\u0001b.txt", FORBIDDEN],
    ["notes.", "that does not end with a space or a ."],
    ["notes ", "that does not end with a space or a ."],
    ["CON", "other than CON, which Windows reserves with or without an extension"],
    ["nul.tar.gz", "other than NUL, which Windows reserves with or without an extension"],
    ["Aux .txt", "other than AUX, which Windows reserves with or without an extension"],
    ["com\u00b9.log", "other than COM\u00b9, which Windows reserves with or without an extension"],
    ["LPT9", "other than LPT9, which Windows reserves with or without an extension"],
  ])("'%s' is rejected at runtime as INTERNAL, saying what is wrong", async (name, expected) => {
    const cwd = await tempDir();
    const command = defineCommand({
      description: "Export",
      output: z.object({ data: t.file() }),
      execution: { effect: "read" },
      run: () => ({ data: content.bytes(bytes("x"), { name }) }),
    });
    const result = await runIn(cwd, command);

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toEqual(
      new TypeError(`content expected an Artifact name ${expected}, got '${name}'`),
    );
    expect(await readdir(cwd)).toEqual([]);
  });

  test.each([
    "CON-episode_ferry.vtt",
    "console.log",
    "COM10",
    "my nul.txt",
    "Nachtz\u00fcge-\u591c.vtt",
  ])("'%s' only resembles a refused one, so the Artifact is written", async (name) => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(z.object({ data: t.file() }), { data: content.bytes(bytes("x"), { name }) }),
    );

    expect(result.artifacts.map((ref) => ref.path)).toEqual([artifactPath(cwd, name)]);
  });

  test.each([
    ["../up", "that does not start with a ."],
    ["aux", "other than AUX, which Windows reserves with or without an extension"],
  ])("from the unsafe field key '%s' is rejected as INTERNAL", async (key, expected) => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(z.object({ [key]: t.file() }), { [key]: bytes("x") }),
    );

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toEqual(
      new TypeError(
        `The output field '${key}' expected an Artifact name ${expected}, got '${key}.bin'`,
      ),
    );
    expect(await readdir(cwd)).toEqual([]);
  });

  test("declared unsafe on the type throws when the schema is built", () => {
    const unsafe: string = "../x";
    expect(() => t.file({ name: unsafe })).toThrow(TypeError);
  });
});

describe("a union of plain data and a Resource type", () => {
  test("keeps plain data inline and writes Content as an Artifact", async () => {
    const cwd = await tempDir();
    const output = z.object({
      a: z.union([z.string(), t.file()]),
      b: z.union([z.string(), t.file()]),
    });
    const result = await runIn(cwd, returning(output, { a: "inline", b: bytes("x") }));

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { a: "inline", b: { path: artifactPath(cwd, "b.bin") } },
    });
  });
});

describe("a failed Artifact write", () => {
  test.each([
    [{ effect: "read" } as const, "not_applied", "none"],
    [{ effect: "write", idempotency: "natural" } as const, "applied", "retry"],
    [{ effect: "destructive", idempotency: "none" } as const, "applied", "reconcile"],
  ])("on %o is ARTIFACT_WRITE_FAILED, exit 5, outcome %s", async (execution, outcome, strategy) => {
    const cwd = await tempDir();
    await writeFile(join(cwd, ".fixture"), "a file where the Workspace goes");
    const command: LoadedCommand = {
      ...returning(z.object({ log: t.file() }), { log: bytes("x") }),
      execution,
    };
    const result = await runIn(cwd, command, ["--yes"]);

    expect(result.exitCode).toBe(5);
    expect(result.stdout).toBe("");
    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "ARTIFACT_WRITE_FAILED", outcome, recovery: { strategy } },
      meta: { runId: RUN_ID, durationMs: 0, warnings: [] },
    });
    expect(JSON.parse(result.stderr)).toHaveProperty(
      "error.message",
      expect.stringMatching(/^Could not write the Artifact 'log\.bin' \(E[A-Z]+\)$/u),
    );
    expect(result).not.toHaveProperty("thrown");
  });
});

async function mode(path: string): Promise<string> {
  return ((await stat(path)).mode & 0o777).toString(8);
}

describe.skipIf(platform() === "win32")("on POSIX", () => {
  test("Workspace directories are 0700 and Artifacts 0600", async () => {
    const cwd = await tempDir();
    const result = await runIn(cwd, returning(z.object({ log: t.file() }), { log: bytes("x") }));

    expect(await mode(join(cwd, ".fixture"))).toBe("700");
    expect(await mode(join(cwd, ".fixture", "artifacts", RUN_ID))).toBe("700");
    expect(await mode(artifactPath(cwd, "log.bin"))).toBe("600");
    expect(result.exitCode).toBe(0);
  });
});

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { content, defineCli, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const META = { runId: RUN_ID, durationMs: 0, warnings: [] };

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

function returning(value: unknown, output: z.core.$ZodType = t.file({ mimeType: "text/plain" })) {
  let calls = 0;
  const command: LoadedCommand = {
    description: "Export a report",
    output,
    execution: { effect: "read" },
    errors: [],
    run: () => {
      calls += 1;
      return value;
    },
  };
  return { command, calls: () => calls };
}

async function runIn(cwd: string, command: LoadedCommand, argv: readonly string[]) {
  const cli = defineCli({
    name: "fixture",
    commands: { export: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli, { cwd }).run(["export", ...argv]);
}

describe("--output <path>", () => {
  test("writes the Content to the caller's path instead of the Workspace", async () => {
    const cwd = await tempDir();
    const { command } = returning(bytes("hello"));
    const result = await runIn(cwd, command, ["--output", "report.txt"]);

    const path = join(cwd, "report.txt");
    expect(result.envelope).toEqual({
      ok: true,
      data: { path, mimeType: "text/plain", size: 5 },
      meta: META,
    });
    expect(result.artifacts).toEqual([]);
    expect(await readFile(path, "utf8")).toBe("hello");
    expect(await readdir(cwd)).toEqual(["report.txt"]);
  });

  test("overwrites an existing file and leaves no temporary file beside it", async () => {
    const cwd = await tempDir();
    await mkdir(join(cwd, "out"));
    await writeFile(join(cwd, "out", "report.txt"), "an older and longer report");
    const { command } = returning(content.bytes(bytes("new")));
    const result = await runIn(cwd, command, ["--output=out/report.txt"]);

    expect(result.envelope).toMatchObject({ ok: true, data: { size: 3 } });
    expect(await readFile(join(cwd, "out", "report.txt"), "utf8")).toBe("new");
    expect(await readdir(join(cwd, "out"))).toEqual(["report.txt"]);
  });

  test("copies a File reference the handler returns, keeping the original", async () => {
    const cwd = await tempDir();
    const original = join(cwd, "source.txt");
    await writeFile(original, "kept");
    const ref = { path: original, mimeType: "text/plain", size: 4 };
    const { command } = returning(ref, t.file());
    const result = await runIn(cwd, command, ["--output", "copy.txt"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { path: join(cwd, "copy.txt"), mimeType: "text/plain", size: 4 },
    });
    expect(await readFile(join(cwd, "copy.txt"), "utf8")).toBe("kept");
    expect(await readFile(original, "utf8")).toBe("kept");
  });

  test.each([
    [
      "missing/report.txt",
      (cwd: string) => `--output: Expected an existing directory at ${join(cwd, "missing")}`,
    ],
    [".", (cwd: string) => `--output: Expected a file path, got the directory ${cwd}`],
  ])("rejects %s as INVALID_INPUT before the handler", async (target, message) => {
    const cwd = await tempDir();
    const { command, calls } = returning(bytes("x"));
    const result = await runIn(cwd, command, ["--output", target]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        issues: [{ path: [], kind: "invalid", message: message(cwd) }],
      },
    });
    expect(calls()).toBe(0);
    expect(await readdir(cwd)).toEqual([]);
  });

  test("does not apply to an output that only holds a Resource type", async () => {
    const cwd = await tempDir();
    const { command } = returning({ report: bytes("x") }, z.object({ report: t.file() }));
    const result = await runIn(cwd, command, ["--output", "report.bin"]);

    expect(result.envelope).toMatchObject({
      error: {
        issues: [
          {
            path: [],
            kind: "not_applicable",
            message:
              "--output does not apply to this command: its output is neither a Resource type nor a Collection",
          },
        ],
      },
    });
  });

  test("is not taken together with --value", async () => {
    const cwd = await tempDir();
    const { command } = returning(bytes("x"));
    const result = await runIn(cwd, command, ["--output", "a.txt", "--value", "path"]);

    expect(result.envelope).toMatchObject({
      error: {
        issues: [
          {
            path: [],
            kind: "invalid",
            message: "--value and --output both choose how the result is delivered; give one",
          },
        ],
      },
    });
  });

  test("fails ARTIFACT_WRITE_FAILED when the file cannot be written", async () => {
    const cwd = await tempDir();
    const directory = join(cwd, "out");
    await mkdir(directory);
    const command: LoadedCommand = {
      ...returning(bytes("x")).command,
      execution: { effect: "write", idempotency: "natural" },
      run: async () => {
        await rm(directory, { recursive: true });
        return bytes("x");
      },
    };
    const result = await runIn(cwd, command, ["--output", "out/report.txt"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "ARTIFACT_WRITE_FAILED",
        message: `Could not write --output ${join(directory, "report.txt")} (ENOENT)`,
        outcome: "applied",
        recovery: { strategy: "reconcile" },
      },
    });
    expect(result.exitCode).toBe(5);
    expect(result.artifacts).toEqual([]);
  });

  test("fails ARTIFACT_WRITE_FAILED when the directory became a file", async () => {
    const cwd = await tempDir();
    const directory = join(cwd, "out");
    await mkdir(directory);
    const command: LoadedCommand = {
      ...returning(bytes("x")).command,
      run: async () => {
        await rm(directory, { recursive: true });
        await writeFile(directory, "a file where the directory was");
        return bytes("x");
      },
    };
    const result = await runIn(cwd, command, ["--output", "out/report.txt"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "ARTIFACT_WRITE_FAILED", outcome: "not_applied" },
    });
    const message = result.envelope?.ok === false ? result.envelope.error.message : "";
    expect(message).toMatch(/^Could not write --output .+report\.txt \(E[A-Z]+\)$/v);
    expect(result).toMatchObject({ exitCode: 5, artifacts: [] });
    expect(result).not.toHaveProperty("thrown");
  });
});

describe("--value on a Resource type", () => {
  test("prints a field of the File reference the Content became", async () => {
    const cwd = await tempDir();
    const output = z.object({ report: t.file({ mimeType: "text/plain" }) });
    const { command } = returning({ report: bytes("hello") }, output);
    const result = await runIn(cwd, command, ["--value", "report.path"]);

    const path = join(cwd, ".fixture", "artifacts", RUN_ID, "report.txt");
    expect(result.stdout).toBe(`${path}\n`);
    expect(result.artifacts).toEqual([{ path, mimeType: "text/plain", size: 5 }]);
  });
});

describe("--value on an image", () => {
  test("accepts the width of its File reference", async () => {
    const cwd = await tempDir();
    const { command } = returning({}, z.object({ photo: t.image().optional() }));
    const result = await runIn(cwd, command, ["--value", "photo.width"]);

    expect(result).toMatchObject({ exitCode: 0, stdout: "", stderr: "" });
  });
});

describe("--output -", () => {
  test("writes the Payload to stdout with no Envelope", async () => {
    const cwd = await tempDir();
    const { command } = returning(Readable.from([bytes("hel"), bytes("lo")]));
    const result = await runIn(cwd, command, ["--output", "-"]);

    expect(result).toMatchObject({ stdout: "hello", stderr: "", exitCode: 0, envelope: null });
    expect(result.artifacts).toEqual([]);
    expect(await readdir(cwd)).toEqual([]);
  });

  test("writes the file a File reference points at", async () => {
    const cwd = await tempDir();
    const original = join(cwd, "source.txt");
    await writeFile(original, "from a file");
    const { command } = returning({ path: original, mimeType: "text/plain", size: 11 });

    expect((await runIn(cwd, command, ["--output=-"])).stdout).toBe("from a file");
  });

  test("still writes a failure Envelope to stderr", async () => {
    const cwd = await tempDir();
    const { command } = returning("not content");
    const result = await runIn(cwd, command, ["--output", "-"]);

    expect(result.stdout).toBe("");
    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(JSON.parse(result.stderr)).toEqual(result.envelope);
  });
});

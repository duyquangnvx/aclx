import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { collection, defineCli, page } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

const Issue = z.object({ id: z.number(), title: z.string() });

const issues = [
  { id: 1, title: "First" },
  { id: 2, title: "Second" },
  { id: 3, title: "Third" },
];

type Args = Parameters<LoadedCommand["run"]>[0];

function listing(output: z.ZodType, run: (args: Args) => unknown): LoadedCommand {
  return { description: "List issues", output, execution: { effect: "read" }, errors: [], run };
}

const paged = collection(Issue, { pagination: { defaultLimit: 2, maxLimit: 2 } });

function cursorOf(args: Args): string | undefined {
  return z.object({ paging: z.object({ cursor: z.string().optional() }) }).parse(args).paging
    .cursor;
}

function pages(failOn?: string): LoadedCommand {
  return listing(paged, (args) => {
    const cursor = cursorOf(args);
    if (cursor !== undefined && cursor === failOn) throw new Error("the source went away");
    const start = cursor === undefined ? 0 : Number(cursor);
    const nextCursor = start + 2 < issues.length ? String(start + 2) : null;
    return page(issues.slice(start, start + 2), { nextCursor });
  });
}

async function runIn(
  cwd: string,
  command: LoadedCommand,
  argv: readonly string[],
  options: { readonly tmpdir?: string } = {},
) {
  const cli = defineCli({
    name: "fixture",
    commands: { list: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli, { cwd, ...options }).run(["list", ...argv]);
}

const JSONL = '{"id":1,"title":"First"}\n{"id":2,"title":"Second"}\n{"id":3,"title":"Third"}\n';

describe("--output <path> on a Collection", () => {
  test("writes the items as JSONL and puts a File reference in data", async () => {
    const cwd = await tempDir();
    const command = listing(collection(Issue), () => page(issues));
    const result = await runIn(cwd, command, ["--output", "issues.jsonl"]);

    const path = join(cwd, "issues.jsonl");
    expect(result.envelope).toEqual({
      ok: true,
      data: { path, mimeType: "application/x-ndjson", size: JSONL.length },
      meta: {
        runId: RUN_ID,
        durationMs: 0,
        warnings: [],
        count: 3,
        nextCursor: null,
        fields: ["id", "title"],
      },
    });
    expect(result.artifacts).toEqual([]);
    expect(await readFile(path, "utf8")).toBe(JSONL);
    expect(await readdir(cwd)).toEqual(["issues.jsonl"]);
  });

  test("writes one page and keeps its next cursor in meta", async () => {
    const cwd = await tempDir();
    const result = await runIn(cwd, pages(), ["--output=page.jsonl", "--fields", "title"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      meta: { count: 2, nextCursor: "2", fields: ["title"] },
    });
    expect(await readFile(join(cwd, "page.jsonl"), "utf8")).toBe(
      '{"title":"First"}\n{"title":"Second"}\n',
    );
  });

  test("writes an empty file for an empty Collection", async () => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      listing(collection(Issue), () => page([])),
      ["--output", "none.jsonl"],
    );

    expect(result.envelope).toMatchObject({ ok: true, data: { size: 0 }, meta: { count: 0 } });
    expect(await readFile(join(cwd, "none.jsonl"), "utf8")).toBe("");
  });
});

describe("--output - on a Collection", () => {
  test("writes the items as JSONL to stdout with no Envelope", async () => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      listing(collection(Issue), () => page(issues)),
      ["--output", "-"],
    );

    expect(result).toMatchObject({ stdout: JSONL, stderr: "", exitCode: 0, envelope: null });
  });

  test("on a paginated Collection needs --all, checked before the handler", async () => {
    const cwd = await tempDir();
    let calls = 0;
    const command = listing(paged, () => {
      calls += 1;
      return page([]);
    });
    const result = await runIn(cwd, command, ["--output", "-"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            path: [],
            kind: "invalid",
            message:
              "--output - on a paginated Collection needs --all, so that stdout holds every item",
          },
        ],
      },
    });
    expect(result.stdout).toBe("");
    expect(calls).toBe(0);
  });

  test("with --all spools the pages under the OS temporary directory and writes them after the last one", async () => {
    const cwd = await tempDir();
    const tmpdir = await tempDir();
    const seen: string[][] = [];
    const command = listing(paged, async (args) => {
      seen.push(await readdir(tmpdir));
      const cursor = cursorOf(args);
      const start = cursor === undefined ? 0 : Number(cursor);
      const nextCursor = start + 2 < issues.length ? String(start + 2) : null;
      return page(issues.slice(start, start + 2), { nextCursor });
    });
    const result = await runIn(cwd, command, ["--all", "--output", "-"], { tmpdir });

    expect(result).toMatchObject({ stdout: JSONL, stderr: "", exitCode: 0 });
    expect(seen.map((entries) => entries.length)).toEqual([1, 1]);
    expect(await readdir(tmpdir)).toEqual([]);
    expect(await readdir(cwd)).toEqual([]);
  });

  test("with --all leaves stdout empty and removes the spool when a later page fails", async () => {
    const cwd = await tempDir();
    const tmpdir = await tempDir();
    const result = await runIn(cwd, pages("2"), ["--all", "--output", "-"], { tmpdir });

    expect(result.stdout).toBe("");
    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(await readdir(tmpdir)).toEqual([]);
    expect(await readdir(cwd)).toEqual([]);
  });
});

describe("the Output budget on a Collection", () => {
  test("fails over the budget with the whole Envelope, meta included, kept", async () => {
    const cwd = await tempDir();
    const cli = defineCli({
      name: "fixture",
      outputBudget: 64,
      commands: {
        list: async () => {
          const command = listing(collection(Issue), () => page(issues));
          return { input: command.input, default: command };
        },
      },
    });
    const result = await testCli(cli, { cwd }).run(["list"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "OUTPUT_LIMIT_EXCEEDED", recovery: { strategy: "correct_input" } },
    });
    const kept = result.artifacts[0]?.path ?? "";
    expect(JSON.parse(await readFile(kept, "utf8"))).toMatchObject({
      ok: true,
      data: issues,
      meta: { count: 3, nextCursor: null },
    });
  });
});

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { content, defineCli, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

function returning(output: z.core.$ZodType, value: unknown): LoadedCommand {
  return {
    description: "Return files",
    output,
    execution: { effect: "read" },
    errors: [],
    run: () => value,
  };
}

async function runIn(cwd: string, command: LoadedCommand) {
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli, { cwd }).run(["cmd"]);
}

function artifactPath(cwd: string, name: string): string {
  return join(cwd, ".fixture", "artifacts", RUN_ID, name);
}

describe("an Artifact's name", () => {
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
    ["case", "A.txt", "a.txt"],
    ["case that changes the length", "stra\u00dfe.txt", "STRASSE.txt"],
    ["case, for the capital \u1e9e", "\u1e9e.txt", "\u00df.txt"],
    ["composed and decomposed Unicode", "\u00e9.txt", "e\u0301.txt"],
    ["the order of combining marks", "a\u0327\u0301.txt", "a\u0301\u0327.txt"],
    ["unpaired surrogates", "\ud800.txt", "\ud801.txt"],
  ])("that differs from another only in %s fails the Run as INTERNAL", async (_, first, second) => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(z.object({ a: t.file(), b: t.file() }), {
        a: content.bytes(bytes("a"), { name: first }),
        b: content.bytes(bytes("b"), { name: second }),
      }),
    );

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toEqual(
      new Error(
        `Two outputs name Artifacts '${first}' and '${second}', which some systems take for the same file; give each a distinct name`,
      ),
    );
    expect(await readdir(cwd)).toEqual([]);
  });

  test("from a field key that differs from another only in case fails the Run as INTERNAL", async () => {
    const cwd = await tempDir();
    const result = await runIn(
      cwd,
      returning(z.object({ Log: t.file(), log: t.file() }), { Log: bytes("a"), log: bytes("b") }),
    );

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toEqual(
      new Error(
        "Two outputs name Artifacts 'Log.bin' and 'log.bin', which some systems take for the same file; give each a distinct name",
      ),
    );
    expect(await readdir(cwd)).toEqual([]);
  });

  test("may differ from another only in an accent", async () => {
    const cwd = await tempDir();
    const output = z.object({ a: t.file({ name: "a.txt" }), b: t.file({ name: "\u00e1.txt" }) });
    const result = await runIn(cwd, returning(output, { a: bytes("a"), b: bytes("b") }));

    expect(result.artifacts.map((ref) => ref.path)).toEqual([
      artifactPath(cwd, "a.txt"),
      artifactPath(cwd, "\u00e1.txt"),
    ]);
    expect(await readFile(artifactPath(cwd, "a.txt"), "utf8")).toBe("a");
  });
});

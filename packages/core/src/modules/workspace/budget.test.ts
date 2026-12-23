import { Buffer } from "node:buffer";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { defineCli, type Execution, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const META = { runId: RUN_ID, durationMs: 0, warnings: [] };
const DEFAULT_BUDGET = 16 * 1024;

function returning(
  value: unknown,
  output: z.core.$ZodType = z.object({ text: z.string() }),
  execution: Execution = { effect: "read" },
): LoadedCommand {
  return { description: "Print text", output, execution, errors: [], run: () => value };
}

async function runIn(
  cwd: string,
  command: LoadedCommand,
  argv: readonly string[] = [],
  outputBudget?: number,
) {
  const cli = defineCli({
    name: "fixture",
    commands: { print: async () => ({ input: command.input, default: command }) },
    ...(outputBudget === undefined ? {} : { outputBudget }),
  });
  return testCli(cli, { cwd }).run(["print", ...argv]);
}

const lineOf = (text: string): string =>
  `${JSON.stringify({ ok: true, data: { text }, meta: META })}\n`;

describe("an Envelope over the Output budget", () => {
  test("fails OUTPUT_LIMIT_EXCEEDED and keeps the whole Envelope as an Artifact", async () => {
    const cwd = await tempDir();
    const text = "x".repeat(DEFAULT_BUDGET);
    const result = await runIn(cwd, returning({ text }));

    const line = lineOf(text);
    const size = Buffer.byteLength(line);
    const saved = {
      path: join(cwd, ".fixture", "artifacts", RUN_ID, "envelope.json"),
      mimeType: "application/json",
      size,
    };
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "OUTPUT_LIMIT_EXCEEDED",
        message: `The Envelope is ${size} bytes, over the Output budget of ${DEFAULT_BUDGET}; the whole Envelope is saved at ${saved.path}`,
        outcome: "not_applied",
        recovery: { strategy: "correct_input" },
        details: { size, limit: DEFAULT_BUDGET, envelope: saved },
      },
      meta: META,
    });
    expect(result).toMatchObject({ exitCode: 2, stdout: "", artifacts: [saved] });
    expect(await readFile(saved.path, "utf8")).toBe(line);
  });

  test.each<[Execution]>([
    [{ effect: "write", idempotency: "natural" }],
    [{ effect: "destructive", idempotency: "keyed" }],
  ])("advises no recovery after a change, on %j", async (execution) => {
    const cwd = await tempDir();
    const command = returning({ text: "x".repeat(DEFAULT_BUDGET) }, undefined, execution);
    const result = await runIn(cwd, command, ["--yes"]);

    expect(result.envelope).toMatchObject({
      error: { code: "OUTPUT_LIMIT_EXCEEDED", outcome: "applied", recovery: { strategy: "none" } },
    });
  });

  test("counts the bytes written to stdout, against the budget set in defineCli", async () => {
    const cwd = await tempDir();
    const text = "é".repeat(20);
    const size = Buffer.byteLength(lineOf(text));

    const within = await runIn(cwd, returning({ text }), [], size);
    const over = await runIn(cwd, returning({ text }), [], size - 1);

    expect(within).toMatchObject({ exitCode: 0, stdout: lineOf(text) });
    expect(over.envelope).toMatchObject({
      error: { code: "OUTPUT_LIMIT_EXCEEDED", details: { size, limit: size - 1 } },
    });
  });

  test.each(["envelope.json", "Envelope.JSON"])(
    "gets a name of its own beside an Artifact called %s",
    async (name) => {
      const cwd = await tempDir();
      const output = z.object({ report: t.file({ name }) });
      const command = returning({ report: new TextEncoder().encode("{}") }, output);
      const result = await runIn(cwd, command, [], 10);

      const artifacts = join(cwd, ".fixture", "artifacts", RUN_ID);
      expect(result.artifacts.map((artifact) => artifact.path)).toEqual([
        join(artifacts, name),
        join(artifacts, "envelope-2.json"),
      ]);
      expect(await readFile(join(artifacts, name), "utf8")).toBe("{}");
    },
  );

  test("fails ARTIFACT_WRITE_FAILED when the Envelope cannot be saved", async () => {
    const cwd = await tempDir();
    await writeFile(join(cwd, ".fixture"), "not a directory");
    const result = await runIn(cwd, returning({ text: "too long" }), [], 10);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "ARTIFACT_WRITE_FAILED", outcome: "not_applied" },
    });
    const message = result.envelope?.ok === false ? result.envelope.error.message : "";
    expect(message).toMatch(/^Could not write the Artifact 'envelope\.json' \(E[A-Z]+\)$/v);
    expect(result).toMatchObject({ exitCode: 5, stdout: "", artifacts: [] });
  });
});

describe("a --dry-run Envelope over the Output budget", () => {
  const remove = "x".repeat(DEFAULT_BUDGET);
  const planned: LoadedCommand = {
    description: "Remove",
    output: z.object({ text: z.string() }),
    execution: { effect: "destructive", idempotency: "none" },
    errors: [],
    planOutput: z.object({ remove: z.string() }),
    plan: () => ({ remove }),
    run: () => ({ text: "done" }),
  };

  test("fails OUTPUT_LIMIT_EXCEEDED with nothing applied, advising correct_input", async () => {
    const cwd = await tempDir();
    const result = await runIn(cwd, planned, ["--dry-run"]);

    const line = `${JSON.stringify({ ok: true, plan: { remove }, meta: META })}\n`;
    const size = Buffer.byteLength(line);
    const saved = {
      path: join(cwd, ".fixture", "artifacts", RUN_ID, "envelope.json"),
      mimeType: "application/json",
      size,
    };
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "OUTPUT_LIMIT_EXCEEDED",
        message: `The Envelope is ${size} bytes, over the Output budget of ${DEFAULT_BUDGET}; the whole Envelope is saved at ${saved.path}`,
        outcome: "not_applied",
        recovery: { strategy: "correct_input" },
        details: { size, limit: DEFAULT_BUDGET, envelope: saved },
      },
      meta: META,
    });
    expect(result).toMatchObject({ exitCode: 2, stdout: "", artifacts: [saved] });
    expect(await readFile(saved.path, "utf8")).toBe(line);
  });

  test("prints within the budget set in defineCli", async () => {
    const cwd = await tempDir();
    const result = await runIn(cwd, planned, ["--dry-run"], 2 * DEFAULT_BUDGET);

    expect(result.envelope).toEqual({ ok: true, plan: { remove }, meta: META });
  });
});

describe("outside the Output budget", () => {
  test("--value prints its scalar whatever its size", async () => {
    const cwd = await tempDir();
    const text = "x".repeat(100);
    const result = await runIn(cwd, returning({ text }), ["--value", "text"], 10);

    expect(result).toMatchObject({ exitCode: 0, stdout: `${text}\n` });
  });

  test("--output writes the Envelope and the Payload whatever their size", async () => {
    const cwd = await tempDir();
    const command = returning(new TextEncoder().encode("x".repeat(100)), t.file());
    const toFile = await runIn(cwd, command, ["--output", "out.bin"], 10);
    const toStdout = await runIn(cwd, command, ["--output", "-"], 10);

    expect(toFile.envelope).toMatchObject({ ok: true, data: { size: 100 } });
    expect(toStdout).toMatchObject({ exitCode: 0, stdout: "x".repeat(100) });
  });

  test("Discovery flags print whatever their size", async () => {
    const cwd = await tempDir();
    const result = await runIn(cwd, returning({ text: "" }), ["--context"], 10);

    expect(result.envelope).toMatchObject({ ok: true });
  });
});

describe("outputBudget", () => {
  test.each([0, -1, 1.5, Number.NaN])("rejects %s at defineCli", (outputBudget) => {
    expect(() => defineCli({ name: "fixture", commands: {}, outputBudget })).toThrow(
      `defineCli() expected outputBudget to be a positive whole number of bytes, got ${outputBudget}`,
    );
  });
});

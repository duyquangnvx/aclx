import { Buffer } from "node:buffer";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { describe, expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { type Cli, collection, next, page, pending, t } from "../../index.ts";
import { testCli } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { issues } from "./tests/next/cli.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const META = { runId: RUN_ID, durationMs: 0, warnings: [] };

const job = z.object({ id: z.string(), state: z.enum(["running", "done"]) });

const throwing = {
  description: "Take an input whose check throws",
  input: { at: z.string().refine((at) => new URL(at).protocol === "https:") },
  output: z.object({}),
  execution: { effect: "read" },
  errors: [],
  run: () => ({}),
} satisfies LoadedCommand;

function starting(
  run: LoadedCommand["run"],
  output: z.core.$ZodType = job,
  more: Partial<LoadedCommand> = {},
): Cli {
  const command: LoadedCommand = {
    description: "Start a job",
    output,
    execution: { effect: "write", idempotency: "none" },
    errors: [],
    run,
    ...more,
  };
  return {
    name: "issues",
    commands: {
      ...issues.commands,
      throwing: async () => ({ input: throwing.input, default: throwing }),
      start: async () => ({ input: command.input, default: command }),
    },
  };
}

const RUNNING = { id: "42x", state: "running" };
const NEXT = next("reopen", { id: "42x" });
const RENDERED = { command: "issues reopen 42x", argv: ["issues", "reopen", "42x"] };
const BYTES = new TextEncoder().encode("hello");

describe("a success built with pending()", () => {
  test("holds the command that asks about the work, as a Bash line and an argv", async () => {
    const cli = starting(() => pending(RUNNING, next("reopen", { id: "42x" })));

    const result = await testCli(cli).run(["start"]);

    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
    expect(result.envelope).toEqual({
      ok: true,
      data: { id: "42x", state: "running" },
      next: { command: "issues reopen 42x", argv: ["issues", "reopen", "42x"] },
      meta: META,
    });
    expect(JSON.parse(result.stdout)).toEqual(result.envelope);
  });

  test("carries the Input document as stdin when the command reads one", async () => {
    const cli = starting(() => pending(RUNNING, next("reopen", { id: "1234", note: null })));

    const { envelope } = await testCli(cli).run(["start"]);

    expect(envelope).toMatchObject({
      ok: true,
      next: {
        command: `issues reopen --input - <<'ACLX_INPUT'\n{"id":"1234","note":null}\nACLX_INPUT`,
        argv: ["issues", "reopen", "--input", "-"],
        stdin: { id: "1234", note: null },
      },
    });
  });

  test("has its data checked like any other result", async () => {
    const extra = { ...RUNNING, token: "s3cret" };
    const parsed = await testCli(starting(() => pending(extra, NEXT))).run(["start"]);
    const broken = await testCli(starting(() => pending({ id: 1 }, NEXT))).run(["start"]);

    expect(parsed.envelope).toMatchObject({ ok: true, data: RUNNING });
    expect(parsed.stdout).not.toContain("s3cret");
    expect(broken).toMatchObject({
      exitCode: 5,
      stdout: "",
      envelope: { ok: false, error: { code: "INTERNAL", outcome: "applied" } },
    });
  });

  test("has its Content delivered as an Artifact", async () => {
    const output = z.object({ log: t.file({ mimeType: "text/plain" }), state: z.string() });
    const cli = starting(() => pending({ log: BYTES, state: "running" }, NEXT), output);

    await using client = testCli(cli);

    const { envelope, artifacts } = await client.run(["start"]);

    const [log] = artifacts;
    expect(envelope).toEqual({
      ok: true,
      data: { log, state: "running" },
      next: RENDERED,
      meta: META,
    });
    expect(await readFile(log?.path ?? "", "utf8")).toBe("hello");
  });

  test("keeps its next when --output names a file", async () => {
    const cli = starting(() => pending(BYTES, NEXT), t.file({ mimeType: "text/plain" }));
    const cwd = await mkdtemp(join(tmpdir(), "aclx-pending-"));
    onTestFinished(async () => rm(cwd, { recursive: true }));

    const { envelope } = await testCli(cli, { cwd }).run(["start", "--output", "log.txt"]);

    const path = join(cwd, "log.txt");
    expect(envelope).toEqual({
      ok: true,
      data: { path, mimeType: "text/plain", size: 5 },
      next: RENDERED,
      meta: META,
    });
  });
});

describe("a success without pending()", () => {
  test("has no next", async () => {
    const { envelope } = await testCli(starting(() => RUNNING)).run(["start"]);

    expect(envelope).toEqual({ ok: true, data: RUNNING, meta: META });
  });
});

describe("a next the framework cannot render", () => {
  test.each([
    {
      problem: "names no command",
      suggested: suggestion("elsewhere", {}),
      message: "Dropped the suggested command 'elsewhere': it is not a command of issues",
    },
    {
      problem: "names a module that does not load",
      suggested: next("broken"),
      message: "Dropped the suggested command 'broken': its module could not be loaded",
    },
    {
      problem: "has an input the schema refuses",
      suggested: next("reopen", { id: "ab" }),
      message:
        "Dropped the suggested command 'reopen': the suggested input does not pass its input schema",
    },
    {
      problem: "has an input whose check throws",
      suggested: suggestion("throwing", { at: "nowhere" }),
      message:
        "Dropped the suggested command 'throwing': its input schema threw while the framework checked the suggested input",
    },
  ])("is dropped with a warning when it $problem", async ({ suggested, message }) => {
    const cli = starting(() => pending(RUNNING, suggested));

    const result = await testCli(cli).run(["start"]);

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toEqual({
      ok: true,
      data: RUNNING,
      meta: { ...META, warnings: [{ code: "NEXT_FAILED", message }] },
    });
  });
});

describe("the Output budget", () => {
  test("counts next, and keeps it in the saved Envelope", async () => {
    const line = `${JSON.stringify({ ok: true, data: RUNNING, next: RENDERED, meta: META })}\n`;
    const size = Buffer.byteLength(line);
    const cli = starting(() => pending(RUNNING, NEXT));

    await using roomy = testCli({ ...cli, outputBudget: size });
    await using tight = testCli({ ...cli, outputBudget: size - 1 });

    const within = await roomy.run(["start"]);
    const over = await tight.run(["start"]);

    expect(within.stdout).toBe(line);
    expect(over.envelope).toMatchObject({
      ok: false,
      error: {
        code: "OUTPUT_LIMIT_EXCEEDED",
        outcome: "applied",
        details: { size, limit: size - 1 },
      },
    });
    expect(await readFile(over.artifacts[0]?.path ?? "", "utf8")).toBe(line);
  });
});

describe("a Run that writes no Envelope", () => {
  test("shows only the value with --value", async () => {
    const cli = starting(() => pending(RUNNING, NEXT));

    const result = await testCli(cli).run(["start", "--value", "id"]);

    expect(result).toMatchObject({ exitCode: 0, stdout: "42x\n", stderr: "", envelope: null });
  });

  test("shows only the Content with --output -", async () => {
    const cli = starting(() => pending(Readable.from([BYTES]), NEXT), t.file());

    const result = await testCli(cli).run(["start", "--output", "-"]);

    expect(result).toMatchObject({ exitCode: 0, stdout: "hello", stderr: "", envelope: null });
  });
});

describe("a command with a plan", () => {
  const planned = { planOutput: z.object({}), plan: () => ({}) };

  test("has next in a real run and none in a dry run", async () => {
    const client = testCli(starting(() => pending(RUNNING, NEXT), job, planned));

    const real = await client.run(["start"]);
    const dry = await client.run(["start", "--dry-run"]);

    expect(real.envelope).toEqual({ ok: true, data: RUNNING, next: RENDERED, meta: META });
    expect(dry.envelope).toEqual({
      ok: true,
      plan: {},
      meta: { ...META, runId: expect.any(String) as unknown },
    });
  });

  test("fails as INTERNAL when the plan itself returns pending()", async () => {
    const misplaced = { ...planned, plan: () => pending({}, NEXT) };
    const client = testCli(starting(() => RUNNING, job, misplaced));

    const result = await client.run(["start", "--dry-run"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "INTERNAL", outcome: "not_applied" },
    });
    expect(result.thrown).toEqual(
      new TypeError("pending() is a result of run: a plan starts no work"),
    );
  });
});

test("a Collection returned through pending() fails as INTERNAL", async () => {
  const list = collection(z.object({ id: z.string() }));
  const cli = starting(() => pending(page([{ id: "1" }]), NEXT), list, {
    execution: { effect: "read" },
  });

  const { envelope } = await testCli(cli).run(["start"]);

  expect(envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
});

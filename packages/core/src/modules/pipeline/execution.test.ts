import { z } from "zod";
import { describe, expect, test } from "vitest";

import { defineCli, defineCommand, fail } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { testCli } from "../../testing.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const META = { runId: RUN_ID, durationMs: 0, warnings: [] };

async function runCommand(command: LoadedCommand, argv: readonly string[] = []) {
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli).run(["cmd", ...argv]);
}

const done = z.object({ done: z.boolean() });

const KEY = ["--idempotency-key", "k1"];

function write(confirm?: boolean) {
  return defineCommand({
    description: "Save",
    output: done,
    execution:
      confirm === undefined
        ? { effect: "write", idempotency: "none" }
        : { effect: "write", idempotency: "none", confirm },
    run: () => ({ done: true }),
  });
}

function keyed(run: () => unknown): LoadedCommand {
  return {
    description: "Post",
    output: done,
    execution: { effect: "write", idempotency: "keyed" },
    errors: ["UNAVAILABLE"],
    run,
  };
}

describe("Confirmation", () => {
  const remove = defineCommand({
    description: "Remove everything",
    output: done,
    execution: { effect: "destructive", idempotency: "natural" },
    run: () => ({ done: true }),
  });

  test("a destructive command without --yes fails as CONFIRMATION_REQUIRED before the handler", async () => {
    const result = await runCommand(remove);

    expect(result).toEqual({
      exitCode: 2,
      stdout: "",
      stderr: `{"ok":false,"error":{"code":"CONFIRMATION_REQUIRED","message":"cmd needs --yes","outcome":"not_started","recovery":{"strategy":"correct_input"}},"meta":{"runId":"${RUN_ID}","durationMs":0,"warnings":[]}}\n`,
      envelope: {
        ok: false,
        error: {
          code: "CONFIRMATION_REQUIRED",
          message: "cmd needs --yes",
          outcome: "not_started",
          recovery: { strategy: "correct_input" },
        },
        meta: META,
      },
      artifacts: [],
    });
  });

  test("a destructive command with --yes runs", async () => {
    const result = await runCommand(remove, ["--yes"]);

    expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true, data: { done: true } } });
  });

  test("a write command runs without --yes unless it sets confirm", async () => {
    expect((await runCommand(write())).exitCode).toBe(0);
    expect((await runCommand(write(true))).envelope).toMatchObject({
      error: { code: "CONFIRMATION_REQUIRED" },
    });
    expect((await runCommand(write(false))).exitCode).toBe(0);
  });

  const sync = defineCommand({
    description: "Sync files",
    input: { delete: z.boolean().default(false), count: z.number().optional() },
    output: done,
    execution: { effect: "destructive", idempotency: "natural", confirm: (input) => input.delete },
    run: () => ({ done: true }),
  });

  test.each([
    [[], 0],
    [["--delete"], 2],
    [["--delete", "--yes"], 0],
  ])("a confirm function of the input decides for %j (exit %i)", async (argv, exitCode) => {
    expect((await runCommand(sync, argv)).exitCode).toBe(exitCode);
  });

  test("is checked after input validation", async () => {
    const result = await runCommand(sync, ["--delete", "--count", "x"]);

    expect(result.envelope).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  test("a confirm function that throws fails as INTERNAL before anything started", async () => {
    const boom = new Error("boom");
    const result = await runCommand(
      defineCommand({
        description: "Remove",
        output: done,
        execution: {
          effect: "destructive",
          idempotency: "none",
          confirm: () => {
            throw boom;
          },
        },
        run: () => ({ done: true }),
      }),
    );

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: {
        error: { code: "INTERNAL", outcome: "not_started", recovery: { strategy: "none" } },
      },
      thrown: boom,
    });
  });

  test("--yes is accepted and ignored on a read command", async () => {
    const result = await runCommand(
      defineCommand({
        description: "List",
        output: done,
        execution: { effect: "read" },
        run: () => ({ done: true }),
      }),
      ["--yes"],
    );

    expect(result.exitCode).toBe(0);
  });
});

describe("--dry-run", () => {
  const calls: string[] = [];
  const clean = defineCommand({
    description: "Clean old files",
    input: { older: z.number() },
    output: z.object({ removed: z.array(z.string()) }),
    execution: { effect: "destructive", idempotency: "natural" },
    planOutput: z.object({ remove: z.array(z.string()) }),
    plan: ({ input }) => {
      calls.push("plan");
      return { remove: [`older-than-${input.older}`] };
    },
    run: ({ plan }) => {
      calls.push("run");
      return { removed: plan.remove };
    },
  });

  test("returns the plan without --yes and without running the command", async () => {
    calls.length = 0;
    const result = await runCommand(clean, ["--older", "3", "--dry-run"]);

    expect(result).toEqual({
      exitCode: 0,
      stdout: `{"ok":true,"plan":{"remove":["older-than-3"]},"meta":{"runId":"${RUN_ID}","durationMs":0,"warnings":[]}}\n`,
      stderr: "",
      envelope: { ok: true, plan: { remove: ["older-than-3"] }, meta: META },
      artifacts: [],
    });
    expect(calls).toEqual(["plan"]);
  });

  test("a real run calls plan, then run with the plan", async () => {
    calls.length = 0;
    const result = await runCommand(clean, ["--older", "3", "--yes"]);

    expect(result.envelope).toEqual({
      ok: true,
      data: { removed: ["older-than-3"] },
      meta: META,
    });
    expect(calls).toEqual(["plan", "run"]);
  });

  test("CONFIRMATION_REQUIRED points to --dry-run when the command has a plan", async () => {
    const result = await runCommand(clean, ["--older", "3"]);

    expect(result.envelope).toMatchObject({
      error: {
        code: "CONFIRMATION_REQUIRED",
        message: "cmd needs --yes; pass --dry-run to preview what it would do",
      },
    });
  });

  test("a plan that throws fails as INTERNAL with nothing applied", async () => {
    const boom = new Error("boom");
    const result = await runCommand(
      defineCommand({
        description: "Clean",
        output: done,
        execution: { effect: "write", idempotency: "none" },
        planOutput: z.null(),
        plan: () => {
          throw boom;
        },
        run: () => ({ done: true }),
      }),
      ["--dry-run"],
    );

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: {
        error: { code: "INTERNAL", outcome: "not_applied", recovery: { strategy: "none" } },
      },
      thrown: boom,
    });
  });

  test("hands run the plan as planOutput parses it", async () => {
    const result = await runCommand(
      defineCommand({
        description: "Tag",
        output: z.object({ tag: z.string() }),
        execution: { effect: "write", idempotency: "none" },
        planOutput: z.object({ tag: z.string().default("latest") }),
        plan: () => ({}),
        run: ({ plan }) => ({ tag: plan.tag }),
      }),
    );

    expect(result.envelope).toEqual({ ok: true, data: { tag: "latest" }, meta: META });
  });

  describe("a plan planOutput rejects", () => {
    const ran: string[] = [];
    const wrong: LoadedCommand = {
      description: "Clean",
      output: done,
      execution: { effect: "write", idempotency: "none" },
      errors: [],
      planOutput: z.object({ remove: z.array(z.string()) }),
      plan: () => ({ remove: "all" }),
      run: () => {
        ran.push("run");
        return { done: true };
      },
    };

    test.each([[["--dry-run"]], [[]]])(
      "fails as INTERNAL with nothing applied and never runs, on %j",
      async (argv) => {
        ran.length = 0;
        const result = await runCommand(wrong, argv);

        expect(result).toMatchObject({
          exitCode: 5,
          stdout: "",
          envelope: {
            ok: false,
            error: { code: "INTERNAL", outcome: "not_applied", recovery: { strategy: "none" } },
          },
        });
        expect(result.thrown).toBeInstanceOf(z.ZodError);
        expect(ran).toEqual([]);
      },
    );
  });

  test("on a command without a plan is not_applicable", async () => {
    const result = await runCommand(
      defineCommand({
        description: "Save",
        output: done,
        execution: { effect: "write", idempotency: "none" },
        run: () => ({ done: true }),
      }),
      ["--dry-run"],
    );

    expect(result).toMatchObject({
      exitCode: 2,
      envelope: {
        error: {
          code: "INVALID_INPUT",
          issues: [
            {
              path: [],
              kind: "not_applicable",
              message: "--dry-run does not apply to this command: it has no plan",
            },
          ],
        },
      },
    });
  });
});

describe("defineCommand", () => {
  test.each([
    ["plan without planOutput", { plan: () => null }],
    ["planOutput without plan", { planOutput: z.null() }],
  ])("throws on %s", (_, pairing) => {
    expect(() =>
      // @ts-expect-error -- The type rejects either half alone; an untyped definition gets the same answer at runtime.
      defineCommand({
        description: "Clean",
        output: done,
        execution: { effect: "write", idempotency: "none" },
        run: () => ({ done: true }),
        ...pairing,
      }),
    ).toThrow(
      new TypeError("defineCommand() expected plan and planOutput together, got only one of them"),
    );
  });
});

describe("--idempotency-key", () => {
  const post = defineCommand({
    description: "Post a payment",
    output: z.object({ key: z.string().nullable(), planned: z.string().nullable() }),
    execution: { effect: "write", idempotency: "keyed" },
    planOutput: z.object({ key: z.string().nullable() }),
    plan: ({ idempotencyKey }) => ({ key: idempotencyKey ?? null }),
    run: ({ idempotencyKey, plan }) => ({ key: idempotencyKey ?? null, planned: plan.key }),
  });

  test("hands a keyed command's key to plan and run unchanged", async () => {
    const result = await runCommand(post, ["--idempotency-key", "pay-2026-12-19:01"]);

    expect(result.envelope).toEqual({
      ok: true,
      data: { key: "pay-2026-12-19:01", planned: "pay-2026-12-19:01" },
      meta: META,
    });
  });

  test("is optional, and the handler sees no key without it", async () => {
    const result = await runCommand(post);

    expect(result.envelope).toMatchObject({ ok: true, data: { key: null, planned: null } });
  });

  test.each([
    ["", "--idempotency-key: expected 1 to 255 visible ASCII characters"],
    ["two words", "--idempotency-key: expected 1 to 255 visible ASCII characters"],
    ["k".repeat(256), "--idempotency-key: expected 1 to 255 visible ASCII characters"],
  ])("rejects the key %j as invalid input", async (key, message) => {
    const result = await runCommand(post, [`--idempotency-key=${key}`]);

    expect(result).toMatchObject({
      exitCode: 2,
      envelope: {
        error: { code: "INVALID_INPUT", issues: [{ path: [], kind: "invalid", message }] },
      },
    });
  });

  test("on a command that is not keyed is not_applicable and consumes its value", async () => {
    const result = await runCommand(
      defineCommand({
        description: "Save",
        output: done,
        execution: { effect: "write", idempotency: "natural" },
        run: () => ({ done: true }),
      }),
      ["--idempotency-key", "k1"],
    );

    expect(result.envelope).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            path: [],
            kind: "not_applicable",
            message: "--idempotency-key does not apply to this command: it is not keyed",
          },
        ],
      },
    });
  });

  test.each([
    [["--idempotency-key", "k1"], "retry_same_key"],
    [[], "reconcile"],
  ])("after a possible change with argv %j advises %s", async (argv, strategy) => {
    const thrown = await runCommand(
      keyed(() => {
        throw new Error("boom");
      }),
      argv,
    );
    const failed = await runCommand(
      keyed(() => fail("UNAVAILABLE", { cause: "timeout", outcome: "unknown" })),
      argv,
    );

    expect(thrown.envelope).toMatchObject({ error: { code: "INTERNAL", recovery: { strategy } } });
    expect(failed.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", recovery: { strategy } },
    });
  });

  const CHECK = { command: "fixture cmd", argv: ["fixture", "cmd"] };

  test.each([
    { given: "a key", argv: KEY, outcome: "unknown", recovery: { strategy: "retry_same_key" } },
    { given: "a key", argv: KEY, outcome: "partial", recovery: { strategy: "retry_same_key" } },
    { given: "a key", argv: KEY, outcome: "applied", recovery: { strategy: "retry_same_key" } },
    {
      given: "a key",
      argv: KEY,
      outcome: "not_applied",
      recovery: { strategy: "manual", ...CHECK },
    },
    { given: "no key", argv: [], outcome: "unknown", recovery: { strategy: "manual", ...CHECK } },
  ] as const)(
    "with $given and the outcome $outcome turns manual and a command into $recovery.strategy",
    async ({ argv, outcome, recovery }) => {
      const result = await runCommand(
        keyed(() =>
          fail("UNAVAILABLE", {
            cause: "upstream",
            outcome,
            strategy: "manual",
            command: suggestion("cmd", {}),
          }),
        ),
        argv,
      );

      expect(result.envelope).toHaveProperty("error.recovery", recovery);
      expect(result.envelope).toHaveProperty("meta.warnings", []);
    },
  );

  test("may still say that the input has to change after a key was given", async () => {
    const result = await runCommand(
      keyed(() =>
        fail("UNAVAILABLE", { cause: "upstream", outcome: "unknown", strategy: "correct_input" }),
      ),
      KEY,
    );

    expect(result.envelope).toHaveProperty("error.recovery", { strategy: "correct_input" });
  });

  test("before any change keeps the code's own strategy", async () => {
    const result = await runCommand(
      keyed(() => fail("UNAVAILABLE", { cause: "network" })),
      ["--idempotency-key", "k1"],
    );

    expect(result.envelope).toMatchObject({ error: { recovery: { strategy: "retry" } } });
  });
});

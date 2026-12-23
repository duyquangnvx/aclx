import { z } from "zod";
import { describe, expect, test } from "vitest";

import { type Cli, defineCommand, fail } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { testCli } from "../../testing.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const META = { runId: RUN_ID, durationMs: 0, warnings: [] };

function cliWith(command: LoadedCommand): Cli {
  return {
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  };
}

async function runCommand(command: LoadedCommand, argv: readonly string[]) {
  return testCli(cliWith(command)).run(["cmd", ...argv]);
}

const done = z.object({ done: z.boolean() });

function posting(plan: () => unknown): LoadedCommand {
  return {
    description: "Post",
    output: done,
    execution: { effect: "write", idempotency: "keyed" },
    errors: ["UNAVAILABLE"],
    planOutput: z.null(),
    plan,
    run: () => ({ done: true }),
  };
}

describe("a plan that returns fail()", () => {
  const ran: string[] = [];
  const remove = defineCommand({
    description: "Delete an episode",
    input: { id: z.string() },
    output: done,
    execution: { effect: "destructive", idempotency: "none" },
    errors: ["NOT_FOUND"],
    planOutput: z.object({ remove: z.string() }),
    plan: ({ input }) => {
      if (input.id === "42") return fail("NOT_FOUND", { message: `No episode ${input.id}` });
      return { remove: input.id };
    },
    run: () => {
      ran.push("run");
      return { done: true };
    },
  });

  test("fails a dry run as any failure: on stderr, with the code's exit code and nothing applied", async () => {
    const result = await runCommand(remove, ["--id", "42", "--dry-run"]);

    expect(result).toEqual({
      exitCode: 1,
      stdout: "",
      stderr: `{"ok":false,"error":{"code":"NOT_FOUND","message":"No episode 42","outcome":"not_applied","recovery":{"strategy":"none"}},"meta":{"runId":"${RUN_ID}","durationMs":0,"warnings":[]}}\n`,
      envelope: {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: "No episode 42",
          outcome: "not_applied",
          recovery: { strategy: "none" },
        },
        meta: META,
      },
      artifacts: [],
    });
  });

  test("ends a real run before run is called", async () => {
    ran.length = 0;
    const failed = await runCommand(remove, ["--id", "42", "--yes"]);

    expect(failed).toMatchObject({
      exitCode: 1,
      stdout: "",
      envelope: { error: { code: "NOT_FOUND", outcome: "not_applied" } },
    });
    expect(ran).toEqual([]);

    await runCommand(remove, ["--id", "7", "--yes"]);
    expect(ran).toEqual(["run"]);
  });

  test.each([
    ["a dry run", ["--dry-run"]],
    ["a real run", []],
    ["a real run with a key", ["--idempotency-key", "k1"]],
  ])(
    "gives %s the code's own strategy, since nothing was applied whatever the Idempotency",
    async (_, argv) => {
      const result = await runCommand(
        posting(() => fail("UNAVAILABLE", { cause: "network" })),
        argv,
      );

      expect(result).toMatchObject({
        exitCode: 4,
        envelope: {
          error: {
            code: "UNAVAILABLE",
            outcome: "not_applied",
            recovery: { strategy: "retry" },
            details: { cause: "network" },
          },
        },
      });
    },
  );

  test("may replace the strategy and suggest a command", async () => {
    const result = await runCommand(
      posting(() =>
        fail("UNAVAILABLE", {
          cause: "upstream",
          strategy: "manual",
          command: suggestion("cmd", {}),
        }),
      ),
      ["--dry-run"],
    );

    expect(result.envelope).toMatchObject({
      error: {
        recovery: { strategy: "manual", command: "fixture cmd", argv: ["fixture", "cmd"] },
      },
      meta: { warnings: [] },
    });
  });

  describe.each([[["--dry-run"]], [[]]])("on %j", (argv) => {
    test.each([
      [
        "an undeclared code",
        () => fail("CONFLICT"),
        "fail('CONFLICT') needs 'CONFLICT' in the command's errors or in defineCli's deps.errors",
      ],
      [
        "an outcome that says something may have changed",
        () => fail("UNAVAILABLE", { cause: "timeout", outcome: "unknown" }),
        "fail('UNAVAILABLE') in a plan cannot report outcome 'unknown': a plan changes nothing",
      ],
    ])("is INTERNAL with nothing applied when it reports %s", async (_, planned, message) => {
      const result = await runCommand(posting(planned), argv);

      expect(result).toMatchObject({
        exitCode: 5,
        envelope: {
          error: { code: "INTERNAL", outcome: "not_applied", recovery: { strategy: "none" } },
        },
      });
      expect(result.thrown).toEqual(new TypeError(message));
    });
  });

  test.each([[["--dry-run"]], [[]]])(
    "may use a code the Dependencies factory declares, and the Dependencies are disposed, on %j",
    async (argv) => {
      const events: string[] = [];
      const command: LoadedCommand = {
        ...posting(() => {
          events.push("plan");
          return fail("AUTH_REQUIRED");
        }),
        run: () => {
          events.push("run");
          return { done: true };
        },
      };
      const factory = () => ({
        [Symbol.asyncDispose]: async () => {
          events.push("dispose");
        },
      });
      const cli: Cli = {
        ...cliWith(command),
        deps: { errors: ["AUTH_REQUIRED"], load: async () => ({ default: factory }) },
      };

      const result = await testCli(cli).run(["cmd", ...argv]);

      expect(result).toMatchObject({
        exitCode: 3,
        envelope: { error: { code: "AUTH_REQUIRED", outcome: "not_applied" } },
      });
      expect(events).toEqual(["plan", "dispose"]);
    },
  );
});

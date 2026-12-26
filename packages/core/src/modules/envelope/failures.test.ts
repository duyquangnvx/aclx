import { z } from "zod";
import { describe, expect, test } from "vitest";

import { defineCli, defineCommand, fail } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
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

describe("a declared failure returned by the handler", () => {
  test("is its code on stderr with the catalog exit code, not_applied and the derived strategy", async () => {
    const result = await runCommand(
      defineCommand({
        description: "Find an issue",
        output: z.object({}),
        execution: { effect: "read" },
        errors: ["NOT_FOUND"],
        run: () => fail("NOT_FOUND", { message: "No issue 42" }),
      }),
    );

    expect(result).toEqual({
      exitCode: 1,
      artifacts: [],
      stdout: "",
      stderr: `{"ok":false,"error":{"code":"NOT_FOUND","message":"No issue 42","outcome":"not_applied","recovery":{"strategy":"none"}},"meta":{"runId":"${RUN_ID}","durationMs":0,"warnings":[]}}\n`,
      envelope: {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: "No issue 42",
          outcome: "not_applied",
          recovery: { strategy: "none" },
        },
        meta: META,
      },
    });
  });
});

function failing(
  execution: LoadedCommand["execution"],
  run: () => unknown,
  errors: LoadedCommand["errors"] = [],
): LoadedCommand {
  return { description: "Fail", output: z.object({}), execution, errors, run };
}

const READ = { effect: "read" } as const;

describe("the catalog", () => {
  test.each([
    ["NOT_FOUND", 1, "none"],
    ["CONFLICT", 1, "reconcile"],
    ["USER_ACTION_REQUIRED", 1, "manual"],
    ["AUTH_REQUIRED", 3, "manual"],
    ["PERMISSION_DENIED", 3, "manual"],
  ] as const)(
    "gives %s exit %i and strategy %s when nothing was applied",
    async (code, exitCode, strategy) => {
      const result = await runCommand(failing(READ, () => fail(code), [code]));

      expect(result).toMatchObject({
        exitCode,
        envelope: { error: { code, outcome: "not_applied", recovery: { strategy } } },
      });
      expect(result.envelope).not.toHaveProperty("error.details");
    },
  );

  test.each([
    ["AMBIGUOUS", { candidates: ["a", "b"] }, 1, "correct_input"],
    ["RATE_LIMITED", { retryAfterMs: 1000 }, 4, "retry"],
    ["UNAVAILABLE", { cause: "timeout" }, 4, "retry"],
  ] as const)(
    "carries the details of %s, exit %i and strategy %s",
    async (code, details, exitCode, strategy) => {
      const result = await runCommand(
        failing(READ, () => fail(code, { ...details, message: "Try again" }), [code]),
      );

      expect(result).toMatchObject({
        exitCode,
        envelope: {
          error: {
            code,
            message: "Try again",
            outcome: "not_applied",
            recovery: { strategy },
            details,
          },
        },
      });
    },
  );

  test("gives a code's own message when the handler passes none", async () => {
    const result = await runCommand(
      failing(READ, () => fail("PERMISSION_DENIED"), ["PERMISSION_DENIED"]),
    );

    expect(result.envelope).toMatchObject({ error: { message: "Permission denied" } });
  });
});

describe("the outcome a handler reports", () => {
  test.each([
    ["keyed", "applied", "reconcile"],
    ["keyed", "partial", "reconcile"],
    ["none", "unknown", "reconcile"],
  ] as const)(
    "on a %s write that may have changed state (%s) gives strategy %s",
    async (idempotency, outcome, strategy) => {
      const result = await runCommand(
        failing({ effect: "write", idempotency }, () => fail("CONFLICT", { outcome }), [
          "CONFLICT",
        ]),
      );

      expect(result).toMatchObject({
        exitCode: 1,
        envelope: { error: { code: "CONFLICT", outcome, recovery: { strategy } } },
      });
    },
  );

  test.each([
    { failure: fail("NOT_FOUND", { outcome: "partial" }), strategy: "none" },
    {
      failure: fail("AMBIGUOUS", { candidates: ["a", "b"], outcome: "partial" }),
      strategy: "correct_input",
    },
    { failure: fail("CONFLICT", { outcome: "applied" }), strategy: "reconcile" },
    { failure: fail("CONFLICT", { outcome: "partial" }), strategy: "reconcile" },
    { failure: fail("CONFLICT", { outcome: "unknown" }), strategy: "reconcile" },
    { failure: fail("USER_ACTION_REQUIRED", { outcome: "partial" }), strategy: "manual" },
    { failure: fail("AUTH_REQUIRED", { outcome: "partial" }), strategy: "manual" },
    { failure: fail("PERMISSION_DENIED", { outcome: "partial" }), strategy: "manual" },
    {
      failure: fail("RATE_LIMITED", { retryAfterMs: 1000, outcome: "partial" }),
      strategy: "retry",
    },
    { failure: fail("UNAVAILABLE", { cause: "timeout", outcome: "unknown" }), strategy: "retry" },
  ] as const)(
    "on a natural write leaves the advice to the code: $failure.code, $failure.outcome gives $strategy",
    async ({ failure, strategy }) => {
      const { code, outcome } = failure;
      const result = await runCommand(
        failing({ effect: "write", idempotency: "natural" }, () => failure, [code]),
      );

      expect(result.envelope).toMatchObject({
        error: { code, outcome, recovery: { strategy } },
      });
    },
  );

  test("overrides a transient code's retry once the change may have happened", async () => {
    const result = await runCommand(
      failing(
        { effect: "destructive", idempotency: "none" },
        () => fail("UNAVAILABLE", { cause: "timeout", outcome: "unknown" }),
        ["UNAVAILABLE"],
      ),
      ["--yes"],
    );

    expect(result).toMatchObject({
      exitCode: 4,
      envelope: { error: { outcome: "unknown", recovery: { strategy: "reconcile" } } },
    });
  });

  test("may replace the derived strategy", async () => {
    const result = await runCommand(
      failing(READ, () => fail("NOT_FOUND", { strategy: "correct_input" }), ["NOT_FOUND"]),
    );

    expect(result.envelope).toMatchObject({ error: { recovery: { strategy: "correct_input" } } });
  });
});

describe("a failure the framework raises around the handler", () => {
  const boom = new Error("boom");

  test.each([
    ["natural", "reconcile"],
    ["keyed", "reconcile"],
    ["none", "reconcile"],
  ] as const)(
    "from a throw on a %s write is INTERNAL with outcome unknown and strategy %s",
    async (idempotency, strategy) => {
      const result = await runCommand(
        failing({ effect: "write", idempotency }, () => {
          throw boom;
        }),
      );

      expect(result).toMatchObject({
        exitCode: 5,
        envelope: { error: { code: "INTERNAL", outcome: "unknown", recovery: { strategy } } },
        thrown: boom,
      });
    },
  );

  test("from output that breaks the schema after a write succeeded has outcome applied", async () => {
    const result = await runCommand(
      {
        ...failing({ effect: "destructive", idempotency: "natural" }, () => ({ count: "1" })),
        output: z.object({ count: z.number() }),
      },
      ["--yes"],
    );

    expect(result.envelope).toMatchObject({
      error: { code: "INTERNAL", outcome: "applied", recovery: { strategy: "reconcile" } },
    });
  });

  test("from a command module that fails to load has outcome not_started", async () => {
    const cli = defineCli({
      name: "fixture",
      commands: { cmd: async () => Promise.reject(boom) },
    });

    const result = await testCli(cli).run(["cmd"]);

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: {
        error: {
          code: "INTERNAL",
          message: "Unexpected error in cmd",
          outcome: "not_started",
          recovery: { strategy: "none" },
        },
      },
      thrown: boom,
    });
  });
});

describe("a failure the handler may not return", () => {
  test.each([
    ["an undeclared code", READ, () => fail("NOT_FOUND"), [], "not_applied"],
    [
      "a change on a read command",
      READ,
      () => fail("NOT_FOUND", { outcome: "applied" }),
      ["NOT_FOUND"],
      "not_applied",
    ],
    [
      "retry after a keyed write may have applied",
      { effect: "write", idempotency: "keyed" },
      () => fail("CONFLICT", { outcome: "unknown", strategy: "retry" }),
      ["CONFLICT"],
      "unknown",
    ],
  ] as const)("is INTERNAL when it reports %s", async (_case, execution, run, errors, outcome) => {
    const result = await runCommand(failing(execution, run, errors));

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: { error: { code: "INTERNAL", outcome } },
    });
    expect(result.thrown).toBeInstanceOf(TypeError);
  });

  test.each([
    "UNKNOWN_COMMAND",
    "CONFIRMATION_REQUIRED",
    "OUTPUT_LIMIT_EXCEEDED",
    "DEADLINE_EXCEEDED",
    "CANCELLED",
    "STDOUT_CLOSED",
    "INTERNAL",
    "ARTIFACT_WRITE_FAILED",
    "NOPE",
  ])("is a throw from fail() for %s", (code) => {
    // @ts-expect-error -- a framework-only or unknown code is what this test passes at runtime.
    expect(() => fail(code)).toThrow(TypeError);
  });

  test.each([
    "UNKNOWN_COMMAND",
    "INVALID_INPUT",
    "CONFIRMATION_REQUIRED",
    "OUTPUT_LIMIT_EXCEEDED",
    "DEADLINE_EXCEEDED",
    "CANCELLED",
    "STDOUT_CLOSED",
    "INTERNAL",
    "ARTIFACT_WRITE_FAILED",
    "NOPE",
  ])("is a throw from defineCommand() when errors lists %s", (code) => {
    expect(() =>
      defineCommand({
        description: "Bad",
        output: z.object({}),
        execution: READ,
        // @ts-expect-error -- a framework-only or unknown code is what this test declares at runtime.
        errors: [code],
        run: () => ({}),
      }),
    ).toThrow(TypeError);
  });
});

describe("--debug", () => {
  const secret = new Error("token abc123");
  const throwing = failing(READ, () => {
    throw secret;
  });

  test("writes the thrown message and stack before the INTERNAL Envelope", async () => {
    const result = await runCommand(throwing, ["--debug"]);
    const lines = result.stderr.trimEnd().split("\n");

    expect(lines[0]).toBe("Error: token abc123");
    expect(lines[1]).toMatch(/^ {4}at /u);
    expect(JSON.parse(lines.at(-1) ?? "")).toEqual(result.envelope);
    expect(result.envelope).toMatchObject({ error: { code: "INTERNAL" } });
  });

  test("is absent, so stderr holds only the Envelope without the message", async () => {
    const result = await runCommand(throwing);

    expect(result.stderr).not.toContain("abc123");
    expect(result.stderr.split("\n")).toHaveLength(2);
  });
});

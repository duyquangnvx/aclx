import { z } from "zod";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { type Cli, fail, pending } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { assertFail, testCli } from "../../testing.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const META = { runId: RUN_ID, durationMs: 0, warnings: [] };
const LIMIT_MS = 30_000;
const RAN_OUT = "The limit of --timeout 30s ran out";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

function passDeadline(): void {
  vi.advanceTimersByTime(LIMIT_MS);
}

const READ = { effect: "read" } as const;
const done = z.object({ done: z.boolean() });

function commandOf(run: LoadedCommand["run"], rest: Partial<LoadedCommand> = {}): LoadedCommand {
  return { description: "Work", output: done, execution: READ, errors: [], run, ...rest };
}

function cliWith(command: LoadedCommand): Cli {
  return {
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  };
}

async function runCommand(command: LoadedCommand, argv: readonly string[]) {
  return testCli(cliWith(command)).run(["cmd", ...argv]);
}

describe("a handler that follows signal past the Deadline", () => {
  test("fails with DEADLINE_EXCEEDED, exit code 4 and the Timeout in milliseconds", async () => {
    const result = await runCommand(
      commandOf(({ signal }) => {
        passDeadline();
        signal.throwIfAborted();
        return { done: true };
      }),
      ["--timeout", "30s"],
    );

    expect(result).toMatchObject({ exitCode: 4, stdout: "" });
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        message: RAN_OUT,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { timeoutMs: LIMIT_MS },
      },
      meta: META,
    });
  });
});

const WRITE = { effect: "write", idempotency: "none" } as const;

function late(outcome: () => unknown): () => unknown {
  return () => {
    passDeadline();
    return outcome();
  };
}

describe("a failure the handler returns after the Deadline", () => {
  test("keeps its outcome, message and suggested command under the new Error code", async () => {
    const result = await runCommand(
      commandOf(
        late(() =>
          fail("RATE_LIMITED", {
            retryAfterMs: 1000,
            outcome: "partial",
            strategy: "manual",
            message: "Created Draft 42",
            command: suggestion("cmd", {}),
          }),
        ),
        { execution: WRITE, errors: ["RATE_LIMITED"] },
      ),
      ["--timeout", "30s"],
    );

    expect(result.exitCode).toBe(4);
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        message: `${RAN_OUT}. Created Draft 42`,
        outcome: "partial",
        recovery: { strategy: "reconcile", command: "fixture cmd", argv: ["fixture", "cmd"] },
        details: { timeoutMs: LIMIT_MS },
      },
      meta: META,
    });
  });

  test("without a message of its own leaves only the framework's sentence", async () => {
    const result = await runCommand(
      commandOf(
        late(() => fail("UNAVAILABLE", { cause: "network", outcome: "unknown" })),
        { execution: WRITE, errors: ["UNAVAILABLE"] },
      ),
      ["--timeout", "30s"],
    );

    expect(result.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", message: RAN_OUT, outcome: "unknown" },
    });
  });

  test("keeps the issues of an INVALID_INPUT in its message", async () => {
    const issues = [
      { path: ["to"], message: "Expected a later day" },
      { path: ["from"], message: "Expected a day of this year" },
    ] as const;
    const result = await runCommand(
      commandOf(
        late(() => fail("INVALID_INPUT", { issues })),
        {
          input: { from: z.string(), to: z.string() },
        },
      ),
      ["--timeout", "30s", "--from", "b", "--to", "a"],
    );

    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        message: `${RAN_OUT}. --to: Expected a later day; --from: Expected a day of this year`,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { timeoutMs: LIMIT_MS },
      },
      meta: META,
    });
  });
});

function withFactory(command: LoadedCommand, factory: () => unknown): Cli {
  return {
    ...cliWith(command),
    deps: { errors: ["AUTH_REQUIRED"], load: async () => ({ default: factory }) },
  };
}

function throwsLate(): never {
  passDeadline();
  throw new Error("aborted");
}

describe("a Deadline that passes before the handler starts", () => {
  const ran: string[] = [];
  const command = commandOf(
    () => {
      ran.push("run");
      return { done: true };
    },
    { execution: WRITE },
  );

  beforeEach(() => {
    ran.length = 0;
  });

  const loadedLate: Cli = {
    name: "fixture",
    commands: {
      cmd: async () => {
        passDeadline();
        return { default: command };
      },
    },
  };

  test.each([
    { stage: "loading the command", cli: loadedLate, message: RAN_OUT },
    {
      stage: "a factory that throws",
      cli: withFactory(command, throwsLate),
      message: RAN_OUT,
    },
    {
      stage: "a factory that returns fail()",
      cli: withFactory(command, () => {
        passDeadline();
        return fail("AUTH_REQUIRED", { message: "The key was refused", strategy: "manual" });
      }),
      message: `${RAN_OUT}. The key was refused`,
    },
    {
      stage: "a factory that builds the Dependencies",
      cli: withFactory(command, () => {
        passDeadline();
        return {};
      }),
      message: RAN_OUT,
    },
  ])("during $stage gives not_started and calls no handler", async ({ cli, message }) => {
    const result = await testCli(cli).run(["cmd", "--timeout", "30s"]);

    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        message,
        outcome: "not_started",
        recovery: { strategy: "retry" },
        details: { timeoutMs: LIMIT_MS },
      },
      meta: META,
    });
    expect(ran).toEqual([]);
  });

  test("still disposes the Dependencies it built", async () => {
    const cli = withFactory(command, () => {
      passDeadline();
      return {
        [Symbol.asyncDispose]: async () => {
          ran.push("dispose");
        },
      };
    });

    await testCli(cli).run(["cmd", "--timeout", "30s"]);

    expect(ran).toEqual(["dispose"]);
  });
});

describe("a Deadline that passes during plan", () => {
  const ran: string[] = [];

  function planning(plan: () => unknown): LoadedCommand {
    return commandOf(
      () => {
        ran.push("run");
        return { done: true };
      },
      {
        execution: { effect: "destructive", idempotency: "keyed" },
        errors: ["NOT_FOUND"],
        planOutput: z.object({ remove: z.string() }),
        plan,
      },
    );
  }

  const planned = planning(() => {
    passDeadline();
    return { remove: "a" };
  });

  beforeEach(() => {
    ran.length = 0;
  });

  test.each([
    { ending: "returned its result", command: planned, message: RAN_OUT },
    { ending: "threw", command: planning(throwsLate), message: RAN_OUT },
    {
      ending: "returned fail()",
      command: planning(late(() => fail("NOT_FOUND", { message: "No episode 42" }))),
      message: `${RAN_OUT}. No episode 42`,
    },
  ])("gives not_applied and never calls run, when plan $ending", async ({ command, message }) => {
    const result = await runCommand(command, [
      "--yes",
      "--timeout",
      "30s",
      "--idempotency-key",
      "k1",
    ]);

    expect(result).toMatchObject({
      exitCode: 4,
      envelope: {
        error: {
          code: "DEADLINE_EXCEEDED",
          message,
          outcome: "not_applied",
          recovery: { strategy: "retry" },
        },
      },
    });
    expect(ran).toEqual([]);
  });

  test("leaves a dry run its plan, which is its result", async () => {
    const result = await runCommand(planned, ["--dry-run", "--timeout", "30s"]);

    expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true, plan: { remove: "a" } } });
  });
});

describe("the outcome after a throw past the Deadline", () => {
  const breaksOutput = late(() => ({ done: "yes" }));

  test.each([
    { effect: "read", stage: "run", run: throwsLate, outcome: "not_applied" },
    { effect: "write", stage: "run", run: throwsLate, outcome: "unknown" },
    { effect: "destructive", stage: "run", run: throwsLate, outcome: "unknown" },
    { effect: "read", stage: "the output check", run: breaksOutput, outcome: "not_applied" },
    { effect: "write", stage: "the output check", run: breaksOutput, outcome: "applied" },
    { effect: "destructive", stage: "the output check", run: breaksOutput, outcome: "applied" },
  ] as const)("in $stage of a $effect command is $outcome", async ({ effect, run, outcome }) => {
    const execution = effect === "read" ? READ : { effect, idempotency: "none" as const };
    const result = await runCommand(commandOf(run, { execution }), ["--yes", "--timeout", "30s"]);

    assertFail(result, "DEADLINE_EXCEEDED");
    expect(result.exitCode).toBe(4);
    expect(result.envelope.error.outcome).toBe(outcome);
  });

  test("keeps the thrown error for --debug and for the test", async () => {
    const result = await runCommand(commandOf(throwsLate), ["--debug", "--timeout", "30s"]);

    expect(result.thrown).toEqual(new Error("aborted"));
    expect(result.stderr).toContain("Error: aborted");
  });
});

describe("the strategy of DEADLINE_EXCEEDED", () => {
  const KEY = ["--idempotency-key", "k1"];

  test.each([
    { idempotency: "natural", argv: [], outcome: "not_applied", strategy: "retry" },
    { idempotency: "keyed", argv: [], outcome: "not_applied", strategy: "retry" },
    { idempotency: "keyed", argv: KEY, outcome: "not_applied", strategy: "retry" },
    { idempotency: "none", argv: [], outcome: "not_applied", strategy: "retry" },
    { idempotency: "natural", argv: [], outcome: "unknown", strategy: "retry" },
    { idempotency: "natural", argv: [], outcome: "partial", strategy: "retry" },
    { idempotency: "natural", argv: [], outcome: "applied", strategy: "retry" },
    { idempotency: "keyed", argv: KEY, outcome: "unknown", strategy: "retry_same_key" },
    { idempotency: "keyed", argv: KEY, outcome: "partial", strategy: "retry_same_key" },
    { idempotency: "keyed", argv: KEY, outcome: "applied", strategy: "retry_same_key" },
    { idempotency: "keyed", argv: [], outcome: "unknown", strategy: "reconcile" },
    { idempotency: "keyed", argv: [], outcome: "partial", strategy: "reconcile" },
    { idempotency: "keyed", argv: [], outcome: "applied", strategy: "reconcile" },
    { idempotency: "none", argv: [], outcome: "unknown", strategy: "reconcile" },
    { idempotency: "none", argv: [], outcome: "partial", strategy: "reconcile" },
    { idempotency: "none", argv: [], outcome: "applied", strategy: "reconcile" },
  ] as const)(
    "on a $idempotency write with $argv and $outcome is $strategy",
    async ({ idempotency, argv, outcome, strategy }) => {
      const result = await runCommand(
        commandOf(
          late(() => fail("CONFLICT", { outcome, strategy: "manual" })),
          { execution: { effect: "write", idempotency }, errors: ["CONFLICT"] },
        ),
        ["--timeout", "30s", ...argv],
      );

      assertFail(result, "DEADLINE_EXCEEDED");
      expect(result.envelope.error.outcome).toBe(outcome);
      expect(result.envelope.error.recovery).toEqual({ strategy });
    },
  );
});

describe("a handler that succeeds after the Deadline", () => {
  test("keeps its success and exit code 0", async () => {
    const result = await runCommand(
      commandOf(
        late(() => ({ done: true })),
        { execution: WRITE },
      ),
      ["--timeout", "30s"],
    );

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toEqual({ ok: true, data: { done: true }, meta: META });
  });

  test("keeps the command that asks about unfinished work", async () => {
    const result = await runCommand(
      commandOf(
        late(() => pending({ done: false }, suggestion("cmd", {}))),
        { execution: WRITE },
      ),
      ["--timeout", "30s"],
    );

    expect(result.envelope).toEqual({
      ok: true,
      data: { done: false },
      next: { command: "fixture cmd", argv: ["fixture", "cmd"] },
      meta: META,
    });
  });

  test("above the Output budget still fails with OUTPUT_LIMIT_EXCEEDED", async () => {
    const command = commandOf(
      late(() => "x".repeat(200)),
      { output: z.string() },
    );
    await using client = testCli({ ...cliWith(command), outputBudget: 100 });

    const result = await client.run(["cmd", "--timeout", "30s"]);

    assertFail(result, "OUTPUT_LIMIT_EXCEEDED");
    expect(result.exitCode).toBe(2);
  });
});

describe("a Run that stays within its Timeout", () => {
  test("reports a dependency that did not answer in time as UNAVAILABLE", async () => {
    const result = await runCommand(
      commandOf(
        () => {
          vi.advanceTimersByTime(LIMIT_MS - 1);
          return fail("UNAVAILABLE", { cause: "timeout" });
        },
        { errors: ["UNAVAILABLE"] },
      ),
      ["--timeout", "30s"],
    );

    expect(result.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", details: { cause: "timeout" } },
    });
  });
});

describe("signal", () => {
  const LONGEST_MS = 2_147_483_647;

  test("is one signal for the factory, plan and run, and nothing aborts it without a Timeout", async () => {
    const seen: AbortSignal[] = [];
    const cli: Cli = {
      ...cliWith(
        commandOf(
          ({ signal }) => {
            seen.push(signal);
            vi.advanceTimersByTime(LONGEST_MS);
            return { done: true };
          },
          {
            execution: WRITE,
            planOutput: z.null(),
            plan: ({ signal }) => {
              seen.push(signal);
              return null;
            },
          },
        ),
      ),
      deps: {
        load: async () => ({
          default: ({ signal }) => {
            seen.push(signal);
            return {};
          },
        }),
      },
    };

    const result = await testCli(cli).run(["cmd"]);

    expect(result.exitCode).toBe(0);
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(1);
    expect(seen[0]).toMatchObject({ aborted: false });
  });
});

function blocksLate(): never {
  const until = performance.now() + 50;
  while (performance.now() < until);
  throw new Error("too late");
}

describe("a handler that blocks the event loop past its Deadline", () => {
  test("is reported as stopped, though the timer had no chance to fire", async () => {
    vi.useRealTimers();

    const result = await runCommand(commandOf(blocksLate, { execution: WRITE }), [
      "--timeout",
      "50ms",
    ]);

    assertFail(result, "DEADLINE_EXCEEDED");
    expect(result.exitCode).toBe(4);
  });
});

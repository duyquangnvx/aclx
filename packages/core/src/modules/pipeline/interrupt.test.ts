import { Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { type Cli, collection, fail, page, t } from "../../index.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { assertFail, testCli } from "../../testing.ts";
import { cliWith, commandOf, DESTRUCTIVE, done, READ, WRITE } from "./tests/command.ts";
import { interruptedDuring, type Send, terminal } from "./tests/interrupting.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const META = { runId: RUN_ID, durationMs: 0, warnings: [] };
const GRACE_PERIOD_MS = 500;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a handler that follows signal after an Interrupt", () => {
  test.each([
    { signal: "SIGINT", exitCode: 130 },
    { signal: "SIGTERM", exitCode: 143 },
  ] as const)("fails with CANCELLED and exit code $exitCode after $signal", async (sent) => {
    const { interrupts, send } = terminal();
    const command = commandOf(({ signal }) => {
      send(sent.signal);
      signal.throwIfAborted();
      return { done: true };
    });

    const result = await testCli(cliWith(command)).run(["cmd"], { interrupts });

    expect(result).toMatchObject({ exitCode: sent.exitCode, stdout: "" });
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "CANCELLED",
        message: `${sent.signal} interrupted the Run`,
        outcome: "not_applied",
        recovery: { strategy: "none" },
        details: { signal: sent.signal },
      },
      meta: META,
    });
  });
});

describe("the strategy of CANCELLED", () => {
  const KEY = ["--idempotency-key", "k1"];

  test.each([
    { idempotency: "natural", argv: [], outcome: "not_applied", strategy: "none" },
    { idempotency: "keyed", argv: [], outcome: "not_applied", strategy: "none" },
    { idempotency: "keyed", argv: KEY, outcome: "not_applied", strategy: "none" },
    { idempotency: "none", argv: [], outcome: "not_applied", strategy: "none" },
    { idempotency: "natural", argv: [], outcome: "unknown", strategy: "reconcile" },
    { idempotency: "natural", argv: [], outcome: "partial", strategy: "reconcile" },
    { idempotency: "natural", argv: [], outcome: "applied", strategy: "reconcile" },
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
      const { interrupts, send } = terminal();
      const command = commandOf(
        () => {
          send("SIGINT");
          return fail("RATE_LIMITED", { retryAfterMs: 1, outcome, strategy: "manual" });
        },
        { execution: { effect: "write", idempotency }, errors: ["RATE_LIMITED"] },
      );

      const result = await testCli(cliWith(command)).run(["cmd", ...argv], { interrupts });

      assertFail(result, "CANCELLED");
      expect(result.envelope.error.outcome).toBe(outcome);
      expect(result.envelope.error.recovery).toEqual({ strategy });
    },
  );
});

const ENDINGS = [
  {
    ending: "throws",
    work: (send: Send) => {
      send("SIGTERM");
      throw new Error("aborted");
    },
  },
  {
    ending: "never ends",
    work: async (send: Send) => {
      send("SIGTERM");
      queueMicrotask(() => {
        vi.advanceTimersByTime(GRACE_PERIOD_MS);
      });
      return new Promise<never>(() => {});
    },
  },
];

describe.each(ENDINGS)("the outcome when a stage $ending after an Interrupt", ({ work }) => {
  const ran: string[] = [];

  function run() {
    ran.push("run");
    return { done: true };
  }

  beforeEach(() => {
    ran.length = 0;
  });

  test.each([
    {
      stage: "loading the command",
      cliOf: (stage: () => unknown): Cli => ({
        name: "fixture",
        commands: {
          cmd: async () => {
            await stage();
            return { default: commandOf(run) };
          },
        },
      }),
      flags: [],
      outcome: "not_started",
      strategy: "none",
    },
    {
      stage: "the Dependencies factory",
      cliOf: (stage: () => unknown) =>
        cliWith(commandOf(run, { execution: WRITE }), {
          deps: { load: async () => ({ default: stage }) },
        }),
      flags: [],
      outcome: "not_started",
      strategy: "none",
    },
    {
      stage: "plan of a write command",
      cliOf: (plan: () => unknown) =>
        cliWith(commandOf(run, { execution: WRITE, planOutput: done, plan })),
      flags: [],
      outcome: "not_applied",
      strategy: "none",
    },
    {
      stage: "run of a read command",
      cliOf: (stage: () => unknown) => cliWith(commandOf(stage)),
      flags: [],
      outcome: "not_applied",
      strategy: "none",
    },
    {
      stage: "run of a write command",
      cliOf: (stage: () => unknown) => cliWith(commandOf(stage, { execution: WRITE })),
      flags: [],
      outcome: "unknown",
      strategy: "reconcile",
    },
    {
      stage: "run of a destructive command",
      cliOf: (stage: () => unknown) => cliWith(commandOf(stage, { execution: DESTRUCTIVE })),
      flags: [],
      outcome: "unknown",
      strategy: "reconcile",
    },
    ...[
      { execution: READ, outcome: "not_applied", strategy: "none" },
      { execution: WRITE, outcome: "applied", strategy: "reconcile" },
      { execution: DESTRUCTIVE, outcome: "applied", strategy: "reconcile" },
    ].map(({ execution, outcome, strategy }) => ({
      stage: `delivery of a ${execution.effect} command`,
      cliOf: (stage: () => unknown) =>
        cliWith(
          commandOf(() => Readable.from(yielding(stage)), {
            execution,
            output: t.file({ mimeType: "text/plain" }),
          }),
        ),
      flags: ["--output", "-"],
      outcome,
      strategy,
    })),
  ])("is $outcome in $stage", async ({ cliOf, flags, outcome, strategy }) => {
    const { interrupts, stage } = interruptedDuring(work);

    const result = await testCli(cliOf(stage)).run(["cmd", "--yes", ...flags], { interrupts });

    expect(result).toMatchObject({ exitCode: 143, stdout: "" });
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "CANCELLED",
        message: "SIGTERM interrupted the Run",
        outcome,
        recovery: { strategy },
        details: { signal: "SIGTERM" },
      },
      meta: META,
    });
    expect(ran).toEqual([]);
  });
});

async function* yielding(chunk: () => unknown) {
  yield await chunk();
}

test.each([
  { execution: READ, outcome: "not_applied", strategy: "none" },
  { execution: WRITE, outcome: "applied", strategy: "reconcile" },
  { execution: DESTRUCTIVE, outcome: "applied", strategy: "reconcile" },
])(
  "a result of a $execution.effect command that breaks its schema after an Interrupt is $outcome",
  async ({ execution, outcome, strategy }) => {
    const { interrupts, stage } = interruptedDuring((send) => {
      send("SIGINT");
      return { done: "yes" };
    });

    const result = await testCli(cliWith(commandOf(stage, { execution }))).run(["cmd", "--yes"], {
      interrupts,
    });

    expect(result).toMatchObject({
      exitCode: 130,
      envelope: { error: { code: "CANCELLED", outcome, recovery: { strategy } } },
    });
  },
);

describe("what a handler returns within the Grace period after an Interrupt", () => {
  test("keeps its outcome, message and suggested command when it is a failure", async () => {
    const { interrupts, send } = terminal();
    const command = commandOf(
      () => {
        send("SIGINT");
        return fail("CONFLICT", {
          outcome: "partial",
          message: "Created Draft 42",
          command: suggestion("cmd", {}),
        });
      },
      { execution: WRITE, errors: ["CONFLICT"] },
    );

    const result = await testCli(cliWith(command)).run(["cmd"], { interrupts });

    expect(result.exitCode).toBe(130);
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "CANCELLED",
        message: "SIGINT interrupted the Run. Created Draft 42",
        outcome: "partial",
        recovery: { strategy: "reconcile", command: "fixture cmd", argv: ["fixture", "cmd"] },
        details: { signal: "SIGINT" },
      },
      meta: META,
    });
  });

  test("stands with exit code 0 when it is a success", async () => {
    const { interrupts, send } = terminal();
    const command = commandOf(
      () => {
        send("SIGINT");
        return { done: true };
      },
      { execution: WRITE },
    );

    const result = await testCli(cliWith(command)).run(["cmd"], { interrupts });

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toEqual({ ok: true, data: { done: true }, meta: META });
  });
});

describe("after an Interrupt nothing new is started", () => {
  test("no run after a plan that returned its result", async () => {
    const { interrupts, send } = terminal();
    const ran: string[] = [];
    const command = commandOf(() => ran.push("run"), {
      execution: WRITE,
      planOutput: done,
      plan: () => {
        send("SIGINT");
        return { done: true };
      },
    });

    const result = await testCli(cliWith(command)).run(["cmd"], { interrupts });

    expect(result.envelope).toMatchObject({
      error: { code: "CANCELLED", outcome: "not_applied", recovery: { strategy: "none" } },
    });
    expect(ran).toEqual([]);
  });

  test("no further page of --all", async () => {
    const { interrupts, send } = terminal();
    let pages = 0;
    const command = commandOf(
      () => {
        pages += 1;
        send("SIGINT");
        return page([{ done: true }], { nextCursor: String(pages) });
      },
      { output: collection(done, { pagination: { defaultLimit: 1, maxLimit: 1 } }) },
    );

    const result = await testCli(cliWith(command)).run(["cmd", "--all"], { interrupts });

    expect(result).toMatchObject({ exitCode: 130, stdout: "" });
    expect(result.envelope).toMatchObject({ error: { code: "CANCELLED", outcome: "not_applied" } });
    expect(pages).toBe(1);
  });

  test("no further chunk of a stream", async () => {
    const { interrupts, send } = terminal();
    function* chunks() {
      yield "one";
      send("SIGINT");
      yield "two";
    }
    const command = commandOf(() => Readable.from(chunks()), {
      output: t.file({ mimeType: "text/plain" }),
    });

    const result = await testCli(cliWith(command)).run(["cmd", "--output", "-"], { interrupts });

    expect(result).toMatchObject({
      exitCode: 130,
      stdout: "one",
      envelope: { error: { code: "CANCELLED" } },
    });
  });
});

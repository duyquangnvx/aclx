import { once } from "node:events";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { type Cli, collection, fail, pending } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { testCli } from "../../testing.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const META = { runId: RUN_ID, durationMs: 0, warnings: [] };
const LIMIT_MS = 30_000;
const GRACE_PERIOD_MS = 500;
const RAN_OUT = "The limit of --timeout 30s ran out";
const LIMITED = ["cmd", "--yes", "--timeout", "30s"];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

const done = z.object({ done: z.boolean() });
const WRITE = { effect: "write", idempotency: "none" } as const;

function commandOf(run: LoadedCommand["run"], rest: Partial<LoadedCommand> = {}): LoadedCommand {
  return { description: "Work", output: done, execution: WRITE, errors: [], run, ...rest };
}

function cliWith(command: LoadedCommand, rest: Partial<Cli> = {}): Cli {
  return {
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
    ...rest,
  };
}

async function pastTheGracePeriod(): Promise<never> {
  queueMicrotask(() => {
    vi.advanceTimersByTime(LIMIT_MS + GRACE_PERIOD_MS);
  });
  return new Promise(() => {});
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe("a run that never ends", () => {
  test.each([
    { execution: { effect: "read" }, outcome: "not_applied", strategy: "retry" },
    { execution: WRITE, outcome: "unknown", strategy: "reconcile" },
    {
      execution: { effect: "destructive", idempotency: "none" },
      outcome: "unknown",
      strategy: "reconcile",
    },
  ] as const)(
    "of a $execution.effect command is reported as $outcome",
    async ({ execution, outcome, strategy }) => {
      const result = await testCli(cliWith(commandOf(pastTheGracePeriod, { execution }))).run(
        LIMITED,
      );

      expect(result).toMatchObject({ exitCode: 4, stdout: "" });
      expect(result.envelope).toEqual({
        ok: false,
        error: {
          code: "DEADLINE_EXCEEDED",
          message: RAN_OUT,
          outcome,
          recovery: { strategy },
          details: { timeoutMs: LIMIT_MS },
        },
        meta: META,
      });
      expect(result).not.toHaveProperty("thrown");
    },
  );
});

describe("a stage before run that never ends", () => {
  const ran: string[] = [];
  const run = () => {
    ran.push("run");
    return { done: true };
  };

  beforeEach(() => {
    ran.length = 0;
  });

  test.each([
    {
      stage: "loading the command",
      cli: { name: "fixture", commands: { cmd: pastTheGracePeriod } } satisfies Cli,
      outcome: "not_started",
    },
    {
      stage: "loading the Dependencies module",
      cli: cliWith(commandOf(run), { deps: { load: pastTheGracePeriod } }),
      outcome: "not_started",
    },
    {
      stage: "the Dependencies factory",
      cli: cliWith(commandOf(run), {
        deps: { load: async () => ({ default: pastTheGracePeriod }) },
      }),
      outcome: "not_started",
    },
    {
      stage: "plan",
      cli: cliWith(commandOf(run, { planOutput: done, plan: pastTheGracePeriod })),
      outcome: "not_applied",
    },
  ])("is reported as $outcome after $stage, and calls no run", async ({ cli, outcome }) => {
    const result = await testCli(cli).run(LIMITED);

    expect(result).toMatchObject({ exitCode: 4, stdout: "" });
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        message: RAN_OUT,
        outcome,
        recovery: { strategy: "retry" },
        details: { timeoutMs: LIMIT_MS },
      },
      meta: META,
    });
    expect(ran).toEqual([]);
  });
});

describe("the Timeout while the command is loading", () => {
  test("turns what its module throws after the Deadline into DEADLINE_EXCEEDED", async () => {
    const broken = new Error("no such module");
    const cli: Cli = {
      name: "fixture",
      commands: {
        cmd: async () => {
          vi.advanceTimersByTime(LIMIT_MS);
          throw broken;
        },
      },
    };

    const result = await testCli(cli).run(["cmd", "--timeout=30s"]);

    expect(result).toMatchObject({
      exitCode: 4,
      envelope: { error: { code: "DEADLINE_EXCEEDED", outcome: "not_started" } },
      thrown: broken,
    });
  });

  test("does not outlast loading when --timeout is the value of another flag", async () => {
    const command = commandOf(
      () => {
        vi.advanceTimersByTime(LIMIT_MS);
        return { done: true };
      },
      { input: { title: z.string(), age: z.string() }, cli: { positional: ["age"] } },
    );

    const result = await testCli(cliWith(command)).run(["cmd", "--title", "--timeout", "30s"]);

    expect(result.envelope).toEqual({ ok: true, data: { done: true }, meta: META });
  });

  test.each([[], ["a word"], ["--input", "-"], ["--title=x"], ["--yes"]])(
    "limits loading when --timeout cannot be the value of what stands before it: %s %s",
    async (...before) => {
      const result = await testCli({
        name: "fixture",
        commands: { cmd: pastTheGracePeriod },
      }).run(["cmd", ...before, "--timeout", "30s"]);

      expect(result.envelope).toMatchObject({
        error: { code: "DEADLINE_EXCEEDED", outcome: "not_started" },
      });
    },
  );

  test("counts while the command is loading, also when only its declaration tells what --timeout is", async () => {
    const command = commandOf(() => ({ done: true }), { input: { dry: z.boolean() } });
    const loadedSlowly = async () => {
      vi.advanceTimersByTime(LIMIT_MS);
      return { input: command.input, default: command };
    };

    const result = await testCli({
      name: "fixture",
      commands: { cmd: loadedSlowly },
    }).run(["cmd", "--yes", "--dry", "--timeout", "30s"]);

    expect(result.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_started" },
    });
  });

  test.each([
    ["--title", "--timeout=30s"],
    ["-t", "--timeout=30s"],
    ["--title", "--timeout", "30s"],
  ])(
    "does not limit loading when --timeout is the value of another flag: %s %s",
    async (...argv) => {
      const command = commandOf(() => ({ done: true }), {
        input: { title: z.string(), age: z.string().optional() },
        cli: { positional: ["age"], alias: { title: "t" } },
      });
      const loadedSlowly = async () => {
        vi.advanceTimersByTime(LIMIT_MS);
        return { input: command.input, default: command };
      };

      const result = await testCli({
        name: "fixture",
        commands: { cmd: loadedSlowly },
      }).run(["cmd", "--yes", ...argv]);

      expect(result.envelope).toEqual({ ok: true, data: { done: true }, meta: META });
    },
  );
});

describe("a run that finishes within the Grace period", () => {
  test("is reported with its result, and its Dependencies are disposed", async () => {
    const disposed: string[] = [];
    const cli = cliWith(
      commandOf(async () => {
        const slept = sleep(LIMIT_MS + GRACE_PERIOD_MS - 1);
        vi.advanceTimersByTime(LIMIT_MS + GRACE_PERIOD_MS - 1);
        await slept;
        return { done: true };
      }),
      disposing(async () => void disposed.push("disposed")),
    );

    const result = await testCli(cli).run(LIMITED);

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toEqual({ ok: true, data: { done: true }, meta: META });
    expect(disposed).toEqual(["disposed"]);
  });
});

describe("a Collection's page that never ends", () => {
  test("is reported as a run that never ends", async () => {
    const command = commandOf(pastTheGracePeriod, {
      output: collection(done),
      execution: { effect: "read" },
    });

    const result = await testCli(cliWith(command)).run(LIMITED);

    expect(result.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied" },
    });
  });
});

describe("a handler the framework stopped waiting for", () => {
  test("keeps its Dependencies, which it may still be using", async () => {
    const disposed: string[] = [];
    const deps = { [Symbol.asyncDispose]: async () => void disposed.push("disposed") };
    const cli = cliWith(commandOf(pastTheGracePeriod), {
      deps: { load: async () => ({ default: () => deps }) },
    });

    const result = await testCli(cli).run(LIMITED);

    expect(result.exitCode).toBe(4);
    expect(disposed).toEqual([]);
  });

  test("may still throw, which changes nothing", async () => {
    const fails = Promise.withResolvers<never>();
    const command = commandOf(async () => {
      void pastTheGracePeriod();
      return fails.promise;
    });

    const result = await testCli(cliWith(command)).run(LIMITED);
    fails.reject(new Error("too late"));
    await new Promise(setImmediate);

    expect(result.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", message: RAN_OUT, outcome: "unknown" },
    });
  });
});

function disposing(dispose: () => Promise<void>): Partial<Cli> {
  return { deps: { load: async () => ({ default: () => ({ [Symbol.asyncDispose]: dispose }) }) } };
}

const NOT_DISPOSED = {
  code: "DISPOSE_FAILED",
  message: "Disposing the Dependencies did not end within the Grace period",
};

describe("a disposal that never ends", () => {
  test("leaves a success standing, with a warning", async () => {
    const cli = cliWith(
      commandOf(() => ({ done: true })),
      disposing(pastTheGracePeriod),
    );

    const result = await testCli(cli).run(LIMITED);

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toEqual({
      ok: true,
      data: { done: true },
      meta: { ...META, warnings: [NOT_DISPOSED] },
    });
  });

  test("leaves a failure from before the Deadline standing, with a warning", async () => {
    const cli = cliWith(
      commandOf(() => fail("NOT_FOUND", { message: "No episode 42" }), { errors: ["NOT_FOUND"] }),
      disposing(pastTheGracePeriod),
    );

    const result = await testCli(cli).run(LIMITED);

    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      error: { code: "NOT_FOUND", message: "No episode 42" },
      meta: { warnings: [NOT_DISPOSED] },
    });
  });
});

describe("a disposal without a Cancellation", () => {
  test("is awaited for longer than a Grace period", async () => {
    const disposed: string[] = [];
    const cli = cliWith(
      commandOf(() => ({ done: true })),
      disposing(async () => {
        const slept = sleep(GRACE_PERIOD_MS * 10);
        vi.advanceTimersByTime(GRACE_PERIOD_MS * 10);
        await slept;
        disposed.push("disposed");
      }),
    );

    const result = await testCli(cli).run(LIMITED);

    expect(result.envelope).toEqual({ ok: true, data: { done: true }, meta: META });
    expect(disposed).toEqual(["disposed"]);
  });
});

describe("a suggested command whose module never loads", () => {
  const UNRENDERED = {
    code: "NEXT_FAILED",
    message: "Dropped the suggested command 'check': its module could not be loaded",
  };
  const disposed: string[] = [];

  beforeEach(() => {
    disposed.length = 0;
  });

  async function runSuggesting(run: LoadedCommand["run"]) {
    const command = commandOf(run, { errors: ["NOT_FOUND"] });
    const cli: Cli = {
      ...cliWith(
        command,
        disposing(async () => void disposed.push("disposed")),
      ),
      commands: { cmd: async () => ({ default: command }), check: pastTheGracePeriod },
    };
    return testCli(cli).run(LIMITED);
  }

  test("is dropped from a success, which stands", async () => {
    const result = await runSuggesting(() => pending({ done: false }, suggestion("check", {})));

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toEqual({
      ok: true,
      data: { done: false },
      meta: { ...META, warnings: [UNRENDERED, NOT_DISPOSED] },
    });
    expect(disposed).toEqual(["disposed"]);
  });

  test("is dropped from a failure returned before the Deadline, which keeps its code", async () => {
    const result = await runSuggesting(() =>
      fail("NOT_FOUND", { message: "No episode 42", command: suggestion("check", {}) }),
    );

    expect(result.exitCode).toBe(1);
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "No episode 42",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: { ...META, warnings: [UNRENDERED, NOT_DISPOSED] },
    });
  });

  test("is dropped from a failure returned after the Deadline, which keeps its outcome", async () => {
    const result = await runSuggesting(() => {
      vi.advanceTimersByTime(LIMIT_MS);
      return fail("NOT_FOUND", {
        message: "Created Draft 42",
        outcome: "partial",
        command: suggestion("check", {}),
      });
    });

    expect(result.exitCode).toBe(4);
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        message: `${RAN_OUT}. Created Draft 42`,
        outcome: "partial",
        recovery: { strategy: "reconcile" },
        details: { timeoutMs: LIMIT_MS },
      },
      meta: { ...META, warnings: [UNRENDERED, NOT_DISPOSED] },
    });
  });
});

function block(): void {
  const until = performance.now() + 2 * GRACE_PERIOD_MS;
  while (performance.now() < until);
}

describe("a handler that blocks the event loop past the Deadline and the Grace period", () => {
  test("has its result reported, and its Dependencies still get a Grace period", async () => {
    vi.useRealTimers();
    const disposed: string[] = [];
    const cli = cliWith(
      commandOf(() => {
        block();
        return { done: true };
      }),
      disposing(async () => {
        await sleep(1);
        disposed.push("disposed");
      }),
    );

    const result = await testCli(cli).run(["cmd", "--timeout", "200ms"]);

    expect(result.envelope).toEqual({ ok: true, data: { done: true }, meta: META });
    expect(disposed).toEqual(["disposed"]);
  });

  test("has a Grace period from the moment the event loop is free", async () => {
    vi.useRealTimers();
    const command = commandOf(async ({ signal }) => {
      block();
      await once(signal, "abort");
      return { done: true };
    });

    const result = await testCli(cliWith(command)).run(["cmd", "--timeout", "200ms"]);

    expect(result.envelope).toEqual({ ok: true, data: { done: true }, meta: META });
  });
});

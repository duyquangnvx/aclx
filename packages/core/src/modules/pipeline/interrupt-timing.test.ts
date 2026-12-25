import { once } from "node:events";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { type Cli, fail } from "../../index.ts";
import { testCli } from "../../testing.ts";
import {
  cliWith,
  commandOf,
  interruptedDuring,
  type Send,
  terminal,
} from "./tests/interrupting.ts";

const GRACE_PERIOD_MS = 500;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

function passingTime(ms: number): void {
  vi.advanceTimersByTime(ms);
}

describe("the first cause", () => {
  const LIMIT_MS = 30_000;
  const LIMITED = ["cmd", "--timeout", "30s"];

  async function runStopping(stop: (send: Send) => void) {
    const { interrupts, stage } = interruptedDuring((send) => {
      stop(send);
      throw new Error("aborted");
    });
    return testCli(cliWith(commandOf(stage))).run(LIMITED, { interrupts });
  }

  test("is the Interrupt when the Deadline passes after it", async () => {
    const result = await runStopping((send) => {
      send("SIGINT");
      passingTime(LIMIT_MS);
    });

    expect(result).toMatchObject({
      exitCode: 130,
      envelope: { error: { code: "CANCELLED", details: { signal: "SIGINT" } } },
    });
  });

  test("is the Deadline when the Interrupt comes after it", async () => {
    const result = await runStopping((send) => {
      passingTime(LIMIT_MS);
      send("SIGINT");
    });

    expect(result).toMatchObject({
      exitCode: 4,
      envelope: { error: { code: "DEADLINE_EXCEEDED", details: { timeoutMs: LIMIT_MS } } },
    });
  });

  test("is the Deadline when a blocked event loop held it back until the Interrupt", async () => {
    vi.useRealTimers();
    const { interrupts, stage } = interruptedDuring((send) => {
      const until = performance.now() + 50;
      while (performance.now() < until);
      send("SIGINT");
      throw new Error("aborted");
    });

    const result = await testCli(cliWith(commandOf(stage))).run(["cmd", "--timeout", "50ms"], {
      interrupts,
    });

    expect(result).toMatchObject({
      exitCode: 4,
      envelope: { error: { code: "DEADLINE_EXCEEDED" } },
    });
  });

  test("is the first of two Interrupts, and the second does not prolong the Grace period", async () => {
    const { interrupts, stage } = interruptedDuring(async (send) => {
      send("SIGTERM");
      queueMicrotask(() => {
        passingTime(GRACE_PERIOD_MS - 1);
        send("SIGINT");
        passingTime(1);
      });
      return new Promise<never>(() => {});
    });

    const result = await testCli(cliWith(commandOf(stage))).run(["cmd"], { interrupts });

    expect(result).toMatchObject({
      exitCode: 143,
      envelope: { error: { code: "CANCELLED", details: { signal: "SIGTERM" } } },
    });
  });
});

function disposing(dispose: () => Promise<void>): Partial<Cli> {
  return {
    deps: { load: async () => ({ default: () => ({ [Symbol.asyncDispose]: dispose }) }) },
  };
}

describe("an Interrupt after the result is decided", () => {
  test.each([
    { returned: "a success", run: () => ({ done: true }), exitCode: 0, envelope: { ok: true } },
    {
      returned: "a failure",
      run: () => fail("NOT_FOUND"),
      exitCode: 1,
      envelope: { ok: false, error: { code: "NOT_FOUND" } },
    },
  ])("leaves $returned standing and ends the disposal", async ({ run, exitCode, envelope }) => {
    const { interrupts, send } = terminal();
    const cli = cliWith(
      commandOf(run, { errors: ["NOT_FOUND"] }),
      disposing(async () => {
        send("SIGINT");
        queueMicrotask(() => {
          passingTime(GRACE_PERIOD_MS);
        });
        return new Promise<never>(() => {});
      }),
    );

    const result = await testCli(cli).run(["cmd"], { interrupts });

    expect(result.exitCode).toBe(exitCode);
    expect(result.envelope).toMatchObject({
      ...envelope,
      meta: {
        warnings: [
          {
            code: "DISPOSE_FAILED",
            message: "Disposing the Dependencies did not end within the Grace period",
          },
        ],
      },
    });
  });

  test("does not abort signal once the Run has ended", async () => {
    const { interrupts, send } = terminal();
    const signals: AbortSignal[] = [];
    const command = commandOf(({ signal }) => {
      signals.push(signal);
      return { done: true };
    });

    await testCli(cliWith(command)).run(["cmd"], { interrupts });
    send("SIGINT");

    expect(signals).toMatchObject([{ aborted: false }]);
  });
});

describe("several Runs at the same time", () => {
  test("are stopped one by one", async () => {
    const terminals = [terminal(), terminal(), terminal()];
    const started = terminals.map(() => Promise.withResolvers<undefined>());
    const runs = terminals.map(async ({ interrupts }, index) => {
      const command = commandOf(async ({ signal }) => {
        started[index]?.resolve(undefined);
        await once(signal, "abort");
        signal.throwIfAborted();
      });
      return testCli(cliWith(command)).run(["cmd"], { interrupts });
    });
    await Promise.all(started.map(async ({ promise }) => promise));

    terminals[1]?.send("SIGTERM");
    const second = await runs[1];
    terminals[2]?.send("SIGINT");
    terminals[0]?.send("SIGINT");
    const all = await Promise.all(runs);

    expect(second).toMatchObject({ exitCode: 143 });
    expect(all).toMatchObject([
      { exitCode: 130, envelope: { error: { details: { signal: "SIGINT" } } } },
      { exitCode: 143, envelope: { error: { details: { signal: "SIGTERM" } } } },
      { exitCode: 130, envelope: { error: { details: { signal: "SIGINT" } } } },
    ]);
  });
});

test.each(["--help", "--schema", "--context", "--version"])(
  "%s listens for no Interrupt",
  async (flag) => {
    let listens = 0;

    await testCli(cliWith(commandOf(() => ({ done: true })))).run([flag], {
      interrupts: () => {
        listens += 1;
      },
    });

    expect(listens).toBe(0);
  },
);

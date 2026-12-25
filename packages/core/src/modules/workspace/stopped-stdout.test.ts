import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { addAbortSignal, Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { type Cli, collection, page, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const LIMIT_MS = 30_000;
const GRACE_PERIOD_MS = 500;
const TO_STDOUT = ["export", "--output", "-", "--timeout", "30s"];
const READ = { effect: "read" } as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

function exporting(run: LoadedCommand["run"], execution: LoadedCommand["execution"] = READ): Cli {
  const command: LoadedCommand = {
    description: "Export a report",
    output: t.file({ mimeType: "text/plain" }),
    execution,
    errors: [],
    run,
  };
  return { name: "fixture", commands: { export: async () => ({ default: command }) } };
}

function ranOut(outcome: string, strategy: string) {
  return {
    ok: false,
    error: {
      code: "DEADLINE_EXCEEDED",
      message: "The limit of --timeout 30s ran out",
      outcome,
      recovery: { strategy },
      details: { timeoutMs: LIMIT_MS },
    },
  };
}

function* oneThenAnotherAfterTheDeadline() {
  yield "one\n";
  vi.advanceTimersByTime(LIMIT_MS);
  yield "two\n";
}

function* wholeThenEndsInTime() {
  yield "whole";
  vi.advanceTimersByTime(LIMIT_MS + GRACE_PERIOD_MS - 1);
}

async function* oneThenWaitsFor(signal: AbortSignal) {
  yield "one";
  setImmediate(() => vi.advanceTimersByTime(LIMIT_MS));
  await once(signal, "abort");
}

async function* oneThenHangsUntil(later: Promise<undefined>, onClose: () => void) {
  try {
    yield "one";
    setImmediate(() => vi.advanceTimersByTime(LIMIT_MS + GRACE_PERIOD_MS));
    await later;
    yield "two";
  } finally {
    onClose();
  }
}

const WAYS = [
  { of: "one page", paged: false },
  { of: "every page of --all", paged: true },
];

async function runListing(items: readonly { readonly n: number }[], paged: boolean) {
  const command: LoadedCommand = {
    description: "List the numbers",
    output: collection(
      z.object({ n: z.number() }),
      paged ? { pagination: { defaultLimit: 1, maxLimit: 1 } } : {},
    ),
    execution: READ,
    errors: [],
    run: () => {
      vi.advanceTimersByTime(LIMIT_MS);
      return page(items);
    },
  };
  const cli: Cli = { name: "fixture", commands: { list: async () => ({ default: command }) } };
  return testCli(cli).run([
    "list",
    "--output",
    "-",
    "--timeout",
    "30s",
    ...(paged ? ["--all"] : []),
  ]);
}

describe("a Deadline that passes while a stream is sent to stdout", () => {
  test.each([
    { execution: READ, outcome: "not_applied", strategy: "retry" },
    {
      execution: { effect: "write", idempotency: "none" },
      outcome: "applied",
      strategy: "reconcile",
    },
    {
      execution: { effect: "destructive", idempotency: "natural", confirm: false },
      outcome: "applied",
      strategy: "retry",
    },
  ] as const)(
    "sends no further chunk, and a $execution.effect command reports $outcome",
    async ({ execution, outcome, strategy }) => {
      const cli = exporting(() => Readable.from(oneThenAnotherAfterTheDeadline()), execution);

      const result = await testCli(cli).run(TO_STDOUT);

      expect(result).toMatchObject({ exitCode: 4, stdout: "one\n" });
      expect(result.envelope).toMatchObject(ranOut(outcome, strategy));
      expect(JSON.parse(result.stderr)).toEqual(result.envelope);
    },
  );
});

describe("a stream that has sent every chunk before the Deadline", () => {
  test("is a success when it ends within the Grace period", async () => {
    const cli = exporting(() => Readable.from(wholeThenEndsInTime()));

    const result = await testCli(cli).run(TO_STDOUT);

    expect(result).toMatchObject({ exitCode: 0, stdout: "whole", stderr: "" });
  });
});

describe("a stream that never ends", () => {
  test("is a failure on stderr, and is closed when it yields again", async () => {
    const later = Promise.withResolvers<undefined>();
    const disposed: string[] = [];
    const closed = Promise.withResolvers<undefined>();
    const cli: Cli = {
      ...exporting(() =>
        Readable.from(oneThenHangsUntil(later.promise, () => closed.resolve(undefined))),
      ),
      deps: {
        load: async () => ({
          default: () => ({ [Symbol.asyncDispose]: async () => void disposed.push("disposed") }),
        }),
      },
    };

    const result = await testCli(cli).run(TO_STDOUT);
    later.resolve(undefined);
    await closed.promise;

    expect(result).toMatchObject({ exitCode: 4, stdout: "one" });
    expect(result.envelope).toMatchObject(ranOut("not_applied", "retry"));
    expect(disposed).toEqual([]);
  });
});

describe("a stream that fails because it follows signal", () => {
  test("is reported as the Deadline, with the error under thrown", async () => {
    const cli = exporting(({ signal }) =>
      addAbortSignal(signal, Readable.from(oneThenWaitsFor(signal))),
    );

    const result = await testCli(cli).run(TO_STDOUT);

    expect(result).toMatchObject({ exitCode: 4, stdout: "one", thrown: { name: "AbortError" } });
    expect(result.envelope).toMatchObject(ranOut("not_applied", "retry"));
  });
});

describe("a result that is complete only after the Deadline", () => {
  test("is sent and a success when it is bytes", async () => {
    const cli = exporting(() => {
      vi.advanceTimersByTime(LIMIT_MS);
      return new TextEncoder().encode("late");
    });

    const result = await testCli(cli).run(TO_STDOUT);

    expect(result).toMatchObject({ exitCode: 0, stdout: "late", stderr: "" });
  });

  test("is sent and a success when it is a file on disk", async () => {
    const path = join(await tempDir(), "source.txt");
    await writeFile(path, "on disk");
    const cli = exporting(() => {
      vi.advanceTimersByTime(LIMIT_MS);
      return { path, mimeType: "text/plain", size: 7 };
    });

    const result = await testCli(cli).run(TO_STDOUT);

    expect(result).toMatchObject({ exitCode: 0, stdout: "on disk", stderr: "" });
  });

  test.each(WAYS)("is sent and a success when it is the items of $of", async ({ paged }) => {
    const result = await runListing([{ n: 1 }], paged);

    expect(result).toMatchObject({ exitCode: 0, stdout: '{"n":1}\n', stderr: "" });
  });

  test("is not sent when it is a stream", async () => {
    const cli = exporting(() => {
      vi.advanceTimersByTime(LIMIT_MS);
      return Readable.from(["late"]);
    });

    const result = await testCli(cli).run(TO_STDOUT);

    expect(result).toMatchObject({ exitCode: 4, stdout: "" });
    expect(result.envelope).toMatchObject(ranOut("not_applied", "retry"));
  });
});

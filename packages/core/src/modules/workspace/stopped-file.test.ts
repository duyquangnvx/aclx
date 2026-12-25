import { once } from "node:events";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { addAbortSignal, Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { type Cli, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const LIMIT_MS = 30_000;
const GRACE_PERIOD_MS = 500;
const LIMITED = ["export", "--timeout", "30s"];
const WRITE = { effect: "write", idempotency: "none" } as const;
const OLDER = "an older report";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

const file = t.file({ mimeType: "text/plain" });

function exporting(
  run: LoadedCommand["run"],
  rest: Partial<Pick<LoadedCommand, "execution" | "output">> = {},
): Cli {
  const command: LoadedCommand = {
    description: "Export a report",
    output: file,
    execution: WRITE,
    errors: [],
    run,
    ...rest,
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

function artifactIn(cwd: string, name: string): string {
  return join(cwd, ".fixture", "artifacts", RUN_ID, name);
}

const PLACES = [
  {
    place: "--output",
    flags: ["--output", "report.txt"],
    at: (cwd: string) => join(cwd, "report.txt"),
  },
  { place: "an Artifact", flags: [], at: (cwd: string) => artifactIn(cwd, "export.txt") },
];

async function* oneThenHangsUntil(later: Promise<undefined>) {
  yield "one";
  setImmediate(() => vi.advanceTimersByTime(LIMIT_MS + GRACE_PERIOD_MS));
  await later;
  yield "two";
}

function* oneAndTwoAroundTheDeadline() {
  yield "one";
  vi.advanceTimersByTime(LIMIT_MS + GRACE_PERIOD_MS - 1);
  yield "two";
}

async function* oneThenWaitsFor(signal: AbortSignal) {
  yield "one";
  setImmediate(() => vi.advanceTimersByTime(LIMIT_MS));
  await once(signal, "abort");
}

const TICK_MS = 100;

async function* ticks() {
  for (;;) {
    await new Promise(setImmediate);
    vi.advanceTimersByTime(TICK_MS);
    yield "tick";
  }
}

async function contentOf(path: string): Promise<string | null> {
  return readFile(path, "utf8").catch(() => null);
}

describe.each(PLACES)("a stream that never ends, written to $place", ({ flags, at }) => {
  test("leaves no file, also when it ends after the failure was reported", async () => {
    const cwd = await tempDir();
    const later = Promise.withResolvers<undefined>();
    const stream = Readable.from(oneThenHangsUntil(later.promise));

    const result = await testCli(
      exporting(() => stream),
      { cwd },
    ).run([...LIMITED, ...flags]);
    later.resolve(undefined);
    await vi.waitUntil(() => stream.closed);
    await vi.waitFor(async () => {
      const names = await readdir(cwd, { recursive: true });
      expect(names.filter((name) => name.endsWith(".tmp"))).toEqual([]);
    });

    expect(result).toMatchObject({ exitCode: 4, stdout: "" });
    expect(result.envelope).toMatchObject(ranOut("applied", "reconcile"));
    expect(await contentOf(at(cwd))).toBeNull();
  });
});

describe.each(PLACES)("a file for $place that the Deadline finds under way", ({ flags, at }) => {
  test("is whole and a success when it is finished within the Grace period", async () => {
    const cwd = await tempDir();
    const cli = exporting(() => Readable.from(oneAndTwoAroundTheDeadline()));

    const result = await testCli(cli, { cwd }).run([...LIMITED, ...flags]);

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({ ok: true, data: { path: at(cwd), size: 6 } });
    expect(await contentOf(at(cwd))).toBe("onetwo");
  });

  test("is absent when its stream fails because it follows signal", async () => {
    const cwd = await tempDir();
    const cli = exporting(({ signal }) =>
      addAbortSignal(signal, Readable.from(oneThenWaitsFor(signal))),
    );

    const result = await testCli(cli, { cwd }).run([...LIMITED, ...flags]);

    expect(result).toMatchObject({ exitCode: 4, stdout: "" });
    expect(result.envelope).toMatchObject(ranOut("applied", "reconcile"));
    expect(await contentOf(at(cwd))).toBeNull();
  });

  test("is written when the handler returns it after the Deadline", async () => {
    const cwd = await tempDir();
    const cli = exporting(() => {
      vi.advanceTimersByTime(LIMIT_MS);
      return new TextEncoder().encode("late");
    });

    const result = await testCli(cli, { cwd }).run([...LIMITED, ...flags]);

    expect(result.exitCode).toBe(0);
    expect(await contentOf(at(cwd))).toBe("late");
  });

  test.each([
    { execution: { effect: "read" }, outcome: "not_applied", strategy: "retry" },
    {
      execution: { effect: "write", idempotency: "natural" },
      outcome: "applied",
      strategy: "retry",
    },
    {
      execution: { effect: "destructive", idempotency: "none", confirm: false },
      outcome: "applied",
      strategy: "reconcile",
    },
  ] as const)(
    "is reported as $outcome with $strategy when a $execution.effect command never finishes it",
    async ({ execution, outcome, strategy }) => {
      const cwd = await tempDir();
      const never = new Promise<undefined>(() => {});
      const cli = exporting(() => Readable.from(oneThenHangsUntil(never)), { execution });

      const result = await testCli(cli, { cwd }).run([...LIMITED, ...flags]);

      expect(result.envelope).toMatchObject(ranOut(outcome, strategy));
    },
  );
});

describe("a keyed command stopped while its file is written", () => {
  test("is to be repeated with the key it was given", async () => {
    const cwd = await tempDir();
    const never = new Promise<undefined>(() => {});
    const cli = exporting(() => Readable.from(oneThenHangsUntil(never)), {
      execution: { effect: "write", idempotency: "keyed" },
    });

    const result = await testCli(cli, { cwd }).run([...LIMITED, "--idempotency-key", "k1"]);

    expect(result.envelope).toMatchObject(ranOut("applied", "retry_same_key"));
  });
});

describe("the older file at --output", () => {
  test("is untouched when the Run is stopped", async () => {
    const cwd = await tempDir();
    const path = join(cwd, "report.txt");
    await writeFile(path, OLDER);
    const never = new Promise<undefined>(() => {});
    const cli = exporting(() => Readable.from(oneThenHangsUntil(never)));

    const result = await testCli(cli, { cwd }).run([...LIMITED, "--output", "report.txt"]);

    expect(result.exitCode).toBe(4);
    expect(await contentOf(path)).toBe(OLDER);
  });
});

describe("a stream that yields for ever", () => {
  test("is cut off when the Grace period is over", async () => {
    const cwd = await tempDir();
    const stream = Readable.from(ticks());

    const result = await testCli(
      exporting(() => stream),
      { cwd },
    ).run([...LIMITED, "--output", "report.txt"]);
    await vi.waitUntil(() => stream.closed);

    expect(result.envelope).toMatchObject(ranOut("applied", "reconcile"));
    expect(await contentOf(join(cwd, "report.txt"))).toBeNull();
  });
});

describe("several Artifacts of which some are written when the Run is stopped", () => {
  test("keeps the written one whole and begins no other", async () => {
    const cwd = await tempDir();
    const later = Promise.withResolvers<undefined>();
    const hangs = Readable.from(oneThenHangsUntil(later.promise));
    const last = Readable.from(["last"]);
    const cli = exporting(() => ({ first: new TextEncoder().encode("first"), hangs, last }), {
      output: z.object({ first: file, hangs: file, last: file }),
    });

    const result = await testCli(cli, { cwd }).run(LIMITED);
    later.resolve(undefined);
    await vi.waitUntil(() => hangs.closed);
    await new Promise(setImmediate);

    expect(result.envelope).toMatchObject(ranOut("applied", "reconcile"));
    expect(await readdir(artifactIn(cwd, "."))).toEqual(["first.txt"]);
    expect(await contentOf(artifactIn(cwd, "first.txt"))).toBe("first");
  });
});

describe("a Resource type that asks for a write only after the framework stopped waiting", () => {
  test("creates nothing", async () => {
    const cwd = await tempDir();
    const later = Promise.withResolvers<undefined>();
    const refused = Promise.withResolvers<unknown>();
    const slow = t.defineType({
      name: "slow",
      output: {
        accepts: (value): value is Uint8Array => value instanceof Uint8Array,
        reference: z.object({ path: z.string() }),
        deliver: async (content, io) => {
          setImmediate(() => vi.advanceTimersByTime(LIMIT_MS + GRACE_PERIOD_MS));
          await later.promise;
          const write = io.write(content, { mimeType: "text/plain" });
          write.catch(refused.resolve);
          return write;
        },
      },
    });
    const cli = exporting(() => new TextEncoder().encode("late"), { output: slow });

    const result = await testCli(cli, { cwd }).run(LIMITED);
    later.resolve(undefined);
    await refused.promise;

    expect(result.envelope).toMatchObject(ranOut("applied", "reconcile"));
    expect(await readdir(cwd)).toEqual([]);
  });
});

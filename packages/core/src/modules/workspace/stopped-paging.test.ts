import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { type Cli, collection, page } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const LIMIT_MS = 30_000;
const LAST_PAGE = 3;
const RAN_OUT = {
  ok: false,
  error: {
    code: "DEADLINE_EXCEEDED",
    message: "The limit of --timeout 30s ran out",
    outcome: "not_applied",
    recovery: { strategy: "retry" },
    details: { timeoutMs: LIMIT_MS },
  },
};
const ALL = ["list", "--all", "--timeout", "30s"];

const withCursor = z.object({ paging: z.object({ cursor: z.string().optional() }) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

function threePagesWithDeadlineDuring(slow: number): {
  readonly cli: Cli;
  readonly requested: number[];
} {
  const requested: number[] = [];
  const command = {
    description: "List the numbers",
    output: collection(z.object({ n: z.number() }), {
      pagination: { defaultLimit: 1, maxLimit: 1 },
    }),
    execution: { effect: "read" },
    errors: [],
    run: (args: unknown) => {
      const n = Number(withCursor.parse(args).paging.cursor ?? "1");
      requested.push(n);
      if (n === slow) vi.advanceTimersByTime(LIMIT_MS);
      return page([{ n }], { nextCursor: n === LAST_PAGE ? null : String(n + 1) });
    },
  } as const;
  return {
    cli: { name: "fixture", commands: { list: async () => ({ default: command }) } },
    requested,
  };
}

describe("a Deadline that passes during --all", () => {
  test.each([
    { to: "the Envelope", output: [] },
    { to: "a file", output: ["--output", "numbers.jsonl"] },
    { to: "stdout", output: ["--output", "-"] },
  ])("stops before the next page when the items go to $to", async ({ output }) => {
    const { cli, requested } = threePagesWithDeadlineDuring(2);

    const result = await testCli(cli, { cwd: await tempDir() }).run([...ALL, ...output]);

    expect(result).toMatchObject({ exitCode: 4, stdout: "", envelope: RAN_OUT });
    expect(requested).toEqual([1, 2]);
  });

  test("leaves the success standing when the last page still arrives", async () => {
    const { cli } = threePagesWithDeadlineDuring(LAST_PAGE);

    const result = await testCli(cli).run(ALL);

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      data: [{ n: 1 }, { n: 2 }, { n: 3 }],
      meta: { count: 3, nextCursor: null },
    });
  });

  test("still writes the file when the last page arrives", async () => {
    const cwd = await tempDir();
    const { cli } = threePagesWithDeadlineDuring(LAST_PAGE);

    const result = await testCli(cli, { cwd }).run([...ALL, "--output", "numbers.jsonl"]);

    expect(result.exitCode).toBe(0);
    expect(await readFile(join(cwd, "numbers.jsonl"), "utf8")).toBe('{"n":1}\n{"n":2}\n{"n":3}\n');
  });

  test("still sends every item to stdout when the last page arrives", async () => {
    const { cli } = threePagesWithDeadlineDuring(LAST_PAGE);

    const result = await testCli(cli).run([...ALL, "--output", "-"]);

    expect(result).toMatchObject({
      exitCode: 0,
      stdout: '{"n":1}\n{"n":2}\n{"n":3}\n',
      stderr: "",
    });
  });
});

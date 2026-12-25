import { appendFile, mkdtemp, rename } from "node:fs/promises";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { type Cli, collection, page } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

vi.mock(import("node:fs/promises"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    appendFile: vi.fn<typeof actual.appendFile>(actual.appendFile),
    mkdtemp: vi.fn<typeof actual.mkdtemp>(actual.mkdtemp),
    rename: vi.fn<typeof actual.rename>(actual.rename),
  };
});

const LIMIT_MS = 30_000;
const GRACE_PERIOD_MS = 500;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

async function pastTheGracePeriod(): Promise<never> {
  setImmediate(() => vi.advanceTimersByTime(LIMIT_MS + GRACE_PERIOD_MS));
  return new Promise(() => {});
}

const command = {
  description: "List the numbers",
  output: collection(z.object({ n: z.number() }), {
    pagination: { defaultLimit: 1, maxLimit: 1 },
  }),
  execution: { effect: "read" },
  errors: [],
  run: () => page([{ n: 1 }]),
} as const;
const cli: Cli = { name: "fixture", commands: { list: async () => ({ default: command }) } };

describe("a file system that never answers while the items of --all are delivered", () => {
  test.each([
    {
      step: "renaming the file into place",
      output: "numbers.jsonl",
      hang: () => vi.mocked(rename).mockImplementationOnce(pastTheGracePeriod),
    },
    {
      step: "creating the spool",
      output: "-",
      hang: () => vi.mocked(mkdtemp).mockImplementationOnce(pastTheGracePeriod),
    },
    {
      step: "adding a page to the spool",
      output: "-",
      hang: () => vi.mocked(appendFile).mockImplementationOnce(pastTheGracePeriod),
    },
  ])("is reported as the Deadline after $step", async ({ output, hang }) => {
    const cwd = await tempDir();
    hang();

    const result = await testCli(cli, { cwd }).run([
      "list",
      "--all",
      "--output",
      output,
      "--timeout",
      "30s",
    ]);

    expect(result).toMatchObject({ exitCode: 4, stdout: "" });
    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { timeoutMs: LIMIT_MS },
      },
    });
  });
});

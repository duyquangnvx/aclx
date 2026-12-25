import { readdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";

import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { z } from "zod";

import { defineCli, defineCommand, t } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

vi.mock(import("node:fs/promises"), async (original) => {
  const actual = await original();
  return { ...actual, rename: vi.fn<typeof actual.rename>(actual.rename) };
});

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

const realRename = vi.mocked(rename).getMockImplementation();
if (realRename === undefined) throw new Error("Expected the mocked rename to wrap the real one");

function busy(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: resource busy or locked, rename`), { code });
}

async function writeLog(cwd: string, argv: readonly string[] = []) {
  const command = defineCommand({
    description: "Write a log",
    output: z.object({ log: t.file({ mimeType: "text/plain" }) }),
    execution: { effect: "read" },
    run: () => ({ log: new TextEncoder().encode("done") }),
  });
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli, { cwd }).run(["cmd", ...argv]);
}

beforeEach(() => {
  vi.mocked(rename).mockReset().mockImplementation(realRename);
});

describe("the rename into place", () => {
  test.each(["EPERM", "EACCES", "EBUSY"])("is retried after %s", async (code) => {
    vi.mocked(rename).mockRejectedValueOnce(busy(code)).mockRejectedValueOnce(busy(code));
    const cwd = await tempDir();
    const result = await writeLog(cwd);

    const path = join(cwd, ".fixture", "artifacts", RUN_ID, "log.txt");
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      data: { log: { path, mimeType: "text/plain", size: 4 } },
    });
    expect(await readFile(path, "utf8")).toBe("done");
    expect(await readdir(join(cwd, ".fixture", "tmp"))).toEqual([]);
  });

  test("gives up after a bounded number of attempts as ARTIFACT_WRITE_FAILED", async () => {
    vi.mocked(rename).mockRejectedValue(busy("EBUSY"));
    const cwd = await tempDir();
    const result = await writeLog(cwd);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "ARTIFACT_WRITE_FAILED",
        message: "Could not write the Artifact 'log.txt' (EBUSY)",
      },
    });
    expect(vi.mocked(rename)).toHaveBeenCalledTimes(5);
  });

  test("is not retried after another error", async () => {
    vi.mocked(rename).mockRejectedValueOnce(busy("ENOSPC"));
    const cwd = await tempDir();
    const result = await writeLog(cwd);

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "ARTIFACT_WRITE_FAILED" } });
    expect(vi.mocked(rename)).toHaveBeenCalledTimes(1);
  });
});

describe("the rename into place after the Grace period", () => {
  test("is not tried again, so no file appears after the failure", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const attempt = Promise.withResolvers<undefined>();
    vi.mocked(rename).mockImplementationOnce(async () => {
      setImmediate(() => vi.advanceTimersByTime(30_500));
      await attempt.promise;
      throw busy("EBUSY");
    });
    const cwd = await tempDir();

    const result = await writeLog(cwd, ["--timeout", "30s"]);
    attempt.resolve(undefined);
    await vi.waitFor(async () => {
      expect(await readdir(join(cwd, ".fixture", "tmp"))).toEqual([]);
    });

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied" },
    });
    expect(vi.mocked(rename)).toHaveBeenCalledTimes(1);
    expect(await readdir(join(cwd, ".fixture", "artifacts", RUN_ID))).toEqual([]);
  });
});

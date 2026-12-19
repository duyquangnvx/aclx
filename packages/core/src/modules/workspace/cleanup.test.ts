import { mkdir, rename, rm } from "node:fs/promises";
import { join, sep } from "node:path";
import { Readable } from "node:stream";

import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { defineCli, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

vi.mock(import("node:fs/promises"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    rename: vi.fn<typeof actual.rename>(actual.rename),
    rm: vi.fn<typeof actual.rm>(actual.rm),
  };
});

const RUN_ID = "019b76da-a800-7000-8000-000000000000";
const CLEANUP_FAILED = {
  code: "CLEANUP_FAILED",
  message: "Removing the Run's temporary files failed",
};

const realRename = vi.mocked(rename).getMockImplementation();
const realRm = vi.mocked(rm).getMockImplementation();
if (realRename === undefined || realRm === undefined) {
  throw new Error("Expected the mocked rename and rm to wrap the real ones");
}

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: simulated`), { code });
}

function isTemporary(path: unknown): boolean {
  const text = String(path);
  return text.includes(`${sep}tmp${sep}${RUN_ID}`) || text.endsWith(`.${RUN_ID}.tmp`);
}

function failCleanup(): void {
  vi.mocked(rm).mockImplementation(async (path, options) => {
    if (isTemporary(path)) throw errno("EBUSY");
    await realRm?.(path, options);
  });
}

function failRename(): void {
  vi.mocked(rename).mockRejectedValue(errno("ENOSPC"));
}

function returning(value: unknown, output: z.core.$ZodType = z.object({ log: t.file() })) {
  const command: LoadedCommand = {
    description: "Write a log",
    output,
    execution: { effect: "write", idempotency: "natural" },
    errors: [],
    run: () => value,
  };
  return command;
}

async function runIn(
  cwd: string,
  command: LoadedCommand,
  argv: readonly string[] = [],
  outputBudget?: number,
) {
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
    ...(outputBudget === undefined ? {} : { outputBudget }),
  });
  return testCli(cli, { cwd }).run(["cmd", ...argv]);
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

beforeEach(() => {
  vi.mocked(rename).mockReset().mockImplementation(realRename);
  vi.mocked(rm).mockReset().mockImplementation(realRm);
});

describe("a temporary path the Run cannot remove", () => {
  test("after a written Artifact keeps the success and adds a CLEANUP_FAILED warning", async () => {
    failCleanup();
    const cwd = await tempDir();
    const result = await runIn(cwd, returning({ log: bytes("x") }));

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { log: { path: join(cwd, ".fixture", "artifacts", RUN_ID, "log.bin") } },
      meta: { warnings: [CLEANUP_FAILED] },
    });
    expect(result.exitCode).toBe(0);
  });

  test("after a failed Artifact write keeps ARTIFACT_WRITE_FAILED and adds the warning", async () => {
    failCleanup();
    failRename();
    const cwd = await tempDir();
    const result = await runIn(cwd, returning({ log: bytes("x") }));

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "ARTIFACT_WRITE_FAILED",
        message: "Could not write the Artifact 'log.bin' (ENOSPC)",
        outcome: "applied",
      },
      meta: { warnings: [CLEANUP_FAILED] },
    });
    expect(result.exitCode).toBe(5);
  });

  test("after a failed --output write keeps ARTIFACT_WRITE_FAILED and adds the warning", async () => {
    failCleanup();
    failRename();
    const cwd = await tempDir();
    await mkdir(join(cwd, "out"));
    const command = returning(bytes("x"), t.file({ mimeType: "text/plain" }));
    const result = await runIn(cwd, command, ["--output", "out/report.txt"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "ARTIFACT_WRITE_FAILED",
        message: `Could not write --output ${join(cwd, "out", "report.txt")} (ENOSPC)`,
      },
      meta: { warnings: [CLEANUP_FAILED] },
    });
  });

  test("after a stream that fails keeps INTERNAL and adds the warning", async () => {
    failCleanup();
    const cwd = await tempDir();
    const failing = new Readable({
      read() {
        this.destroy(new Error("upstream closed"));
      },
    });
    const result = await runIn(cwd, returning({ log: failing }));

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "INTERNAL" },
      meta: { warnings: [CLEANUP_FAILED] },
    });
    expect(result.exitCode).toBe(5);
  });

  test("after an oversized Envelope it keeps OUTPUT_LIMIT_EXCEEDED and adds the warning", async () => {
    failCleanup();
    const cwd = await tempDir();
    const command = returning({ text: "too long" }, z.object({ text: z.string() }));
    const result = await runIn(cwd, command, [], 10);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "OUTPUT_LIMIT_EXCEEDED" },
      meta: { warnings: [CLEANUP_FAILED] },
    });
  });
});

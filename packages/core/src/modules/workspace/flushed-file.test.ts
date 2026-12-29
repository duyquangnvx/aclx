import { type FileHandle, open, rename } from "node:fs/promises";
import { Readable } from "node:stream";

import { expect, test, vi } from "vitest";
import { z } from "zod";

import { defineCli, defineCommand, t } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const steps: string[] = [];

vi.mock(import("node:fs/promises"), async (original) => {
  const actual = await original();
  const watched = async (...args: Parameters<typeof open>): Promise<FileHandle> => {
    const file = await actual.open(...args);
    const sync = file.sync.bind(file);
    file.sync = async () => {
      await sync();
      steps.push("flushed");
    };
    return file;
  };
  const renamed: typeof rename = async (from, to) => {
    steps.push("renamed");
    await actual.rename(from, to);
  };
  return { ...actual, open: watched, rename: renamed };
});

const bytes = (): Uint8Array => new TextEncoder().encode("done");

test.each([
  { content: "bytes", log: bytes },
  { content: "a stream", log: () => Readable.from([bytes()]) },
])("an Artifact of $content is on the disk before its name shows it", async ({ log }) => {
  steps.length = 0;
  const command = defineCommand({
    description: "Write a log",
    output: z.object({ log: t.file({ mimeType: "text/plain" }) }),
    execution: { effect: "read" },
    run: () => ({ log: log() }),
  });
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });

  const { exitCode } = await testCli(cli, { cwd: await tempDir() }).run(["cmd"]);

  expect(exitCode).toBe(0);
  expect(steps).toEqual(["flushed", "renamed"]);
});

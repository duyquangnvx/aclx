import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test } from "vitest";

import { textIfThere } from "./files.ts";

async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "kit-"));
  onTestFinished(() => rm(path, { recursive: true }));
  return path;
}

test("reads a file", async () => {
  const path = join(await folder(), "a.txt");
  await writeFile(path, "text");

  expect(await textIfThere(path)).toBe("text");
});

test("returns null for a file that is not there", async () => {
  expect(await textIfThere(join(await folder(), "none.txt"))).toBeNull();
});

test("throws when the file is there and cannot be read", async () => {
  await expect(textIfThere(await folder())).rejects.toThrow("EISDIR");
});

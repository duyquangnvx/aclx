import { readdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";

import { beforeEach, describe, expect, test, vi } from "vitest";

import { defineCli } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { packageWith, skillMd, tempDir, writeFiles } from "./tests/package.ts";

vi.mock(import("node:fs/promises"), async (original) => {
  const actual = await original();
  return { ...actual, rename: vi.fn<typeof actual.rename>(actual.rename) };
});

const realRename = vi.mocked(rename).getMockImplementation();
if (realRename === undefined) throw new Error("Expected the mocked rename to wrap the real one");

function busy(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: resource busy or locked, rename`), { code });
}

beforeEach(() => {
  vi.mocked(rename).mockReset().mockImplementation(realRename);
});

async function installedThenChanged() {
  const packageRoot = await packageWith({
    "skills/fixture-use/SKILL.md": skillMd("fixture-use", "Old.\n"),
  });
  const home = await tempDir();
  const cli = defineCli({ name: "fixture", commands: {} });
  const client = testCli(cli, { packageRoot, home });
  await client.run(["self", "skills", "install"]);
  await writeFiles(packageRoot, {
    "skills/fixture-use/SKILL.md": skillMd("fixture-use", "New.\n"),
  });
  return { client, skills: join(home, ".agents", "skills") };
}

function intoPlace(from: unknown): boolean {
  return String(from).endsWith(".tmp");
}

describe("replacing an Installed skill's directory", () => {
  test("retries a rename Windows reports as busy", async () => {
    const { client, skills } = await installedThenChanged();
    vi.mocked(rename).mockRejectedValueOnce(busy("EPERM")).mockRejectedValueOnce(busy("EBUSY"));

    const result = await client.run(["self", "skills", "install"]);

    expect(result.exitCode).toBe(0);
    expect(await readFile(join(skills, "fixture-use", "SKILL.md"), "utf8")).toContain("New.");
    expect(await readdir(skills)).toEqual(["fixture-use"]);
  });

  test("moves the old directory back when the new one cannot be renamed into place", async () => {
    const { client, skills } = await installedThenChanged();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (intoPlace(from)) throw busy("EBUSY");
      return realRename(from, to);
    });

    const result = await client.run(["self", "skills", "install"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "INTERNAL", outcome: "unknown", recovery: { strategy: "reconcile" } },
    });
    expect(await readFile(join(skills, "fixture-use", "SKILL.md"), "utf8")).toContain("Old.");
    expect(await readdir(skills)).toEqual(["fixture-use"]);
  });
});

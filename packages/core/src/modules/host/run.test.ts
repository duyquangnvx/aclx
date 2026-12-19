import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

const FIXTURE = join(import.meta.dirname, "tests", "fixture");
const REPO_ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const TSC = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);
const SUCCESS_LINE =
  /^\{"ok":true,"data":\{"message":"hello"\},"meta":\{"runId":"[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}","durationMs":\d+,"warnings":\[\]\}\}\n$/u;

let built = "";

beforeAll(() => {
  const cache = join(REPO_ROOT, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  built = mkdtempSync(join(cache, "aclx-fixture-"));
  const build = spawnSync(
    process.execPath,
    [TSC, "-p", join(FIXTURE, "tsconfig.json"), "--outDir", built],
    { encoding: "utf8" },
  );
  if (build.status !== 0) {
    throw new Error(`Expected the fixture CLI to build, tsc said: ${build.stdout}${build.stderr}`);
  }
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

function runBuilt(...argv: string[]): SpawnSyncReturns<string> {
  const bin = join(built, "modules", "host", "tests", "fixture", "bin.js");
  return spawnSync(process.execPath, [bin, ...argv], { encoding: "utf8" });
}

describe("run(cli) on a real process", () => {
  test("writes the success Envelope to stdout, nothing to stderr, and exits 0", () => {
    const { stdout, stderr, status } = runBuilt("greet");

    expect(stdout).toMatch(SUCCESS_LINE);
    expect(stderr).toBe("");
    expect(status).toBe(0);
  });

  test("writes an INTERNAL failure to stderr only and exits 5", () => {
    const { stdout, stderr, status } = runBuilt("throws");

    expect(stdout).toBe("");
    expect(stderr).toMatch(
      /^\{"ok":false,"error":\{"code":"INTERNAL","message":"Unexpected error in throws",.*\}\n$/u,
    );
    expect(stderr).not.toContain("hunter2");
    expect(status).toBe(5);
  });
});

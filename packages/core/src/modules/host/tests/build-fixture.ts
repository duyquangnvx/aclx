import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";

const FIXTURE = join(import.meta.dirname, "fixture");
const PACKAGE_ROOT = join(import.meta.dirname, "..", "..", "..", "..");
const TSC = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

/** Builds the fixture CLI as a package of its own and returns the new directory, which the caller removes. */
export function buildFixture(): string {
  const cache = join(PACKAGE_ROOT, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  const built = mkdtempSync(join(cache, "aclx-fixture-"));
  const build = spawnSync(
    process.execPath,
    [TSC, "-p", join(FIXTURE, "tsconfig.json"), "--outDir", built],
    { encoding: "utf8" },
  );
  if (build.status !== 0) {
    throw new Error(`Expected the fixture CLI to build, tsc said: ${build.stdout}${build.stderr}`);
  }
  writeFileSync(join(built, "package.json"), JSON.stringify({ type: "module", version: "1.2.3" }));
  writeFileSync(join(built, "CHANGELOG.md"), "# Changelog\n");
  mkdirSync(join(built, "docs"));
  mkdirSync(join(built, "skills", "fixture-use"), { recursive: true });
  writeFileSync(
    join(built, "skills", "fixture-use", "SKILL.md"),
    "---\nname: fixture-use\ndescription: Use the fixture\n---\n{{context}}\n",
  );
  return built;
}

export function fixtureBinIn(built: string): string {
  return join(built, "modules", "host", "tests", "fixture", "bin.js");
}

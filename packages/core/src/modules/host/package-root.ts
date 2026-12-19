import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";

/** Walks up from `start` to the first directory holding a `package.json`. */
export function findPackageRoot(start: string): string | null {
  const parent = dirname(start);
  if (statSync(join(start, "package.json"), { throwIfNoEntry: false })?.isFile() === true) {
    return start;
  }
  return parent === start ? null : findPackageRoot(parent);
}

/** The package root above the test runner's working directory, where `testCli` resolves Shipped resources by default. */
export function runnerPackageRoot(): string | null {
  return findPackageRoot(process.cwd());
}

import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";

type EntryKind = "file" | "file or directory";

function holds(dir: string, entry: string, kind: EntryKind): boolean {
  const stats = statSync(join(dir, entry), { throwIfNoEntry: false });
  return stats !== undefined && (kind === "file or directory" ? true : stats.isFile());
}

function findUp(start: string, entry: string, kind: EntryKind): string | null {
  if (holds(start, entry, kind)) return start;
  const parent = dirname(start);
  return parent === start ? null : findUp(parent, entry, kind);
}

/** Walks up from `start` to the first directory holding a `package.json`. */
export function findPackageRoot(start: string): string | null {
  return findUp(start, "package.json", "file");
}

/** Walks up from `start` to the first directory holding `.git`, a directory or a worktree's file; git itself is never run. */
export function findGitRoot(start: string): string | null {
  return findUp(start, ".git", "file or directory");
}

/** The package root above the test runner's working directory, where `testCli` resolves Shipped resources by default. */
export function runnerPackageRoot(): string | null {
  return findPackageRoot(process.cwd());
}

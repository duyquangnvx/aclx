import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const MAX_ATTEMPTS = 3;
const TAIL_LINES = 60;
const KEEP_WORKING = 2;
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

const stopInputSchema = z.object({ session_id: z.string().regex(/^[\w-]+$/u) });

const git = (args: readonly string[]): string =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: MAX_BUFFER_BYTES });

const hasHead = (): boolean =>
  spawnSync("git", ["rev-parse", "--verify", "--quiet", "HEAD"]).status === 0;

function changesSinceHead(): string | undefined {
  const diff = hasHead()
    ? git(["diff", "HEAD", "--binary"])
    : git(["diff", "--cached", "--binary"]) + git(["diff", "--binary"]);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"])
    .split("\0")
    .filter(Boolean);
  if (diff === "" && untracked.length === 0) return undefined;
  const contents =
    untracked.length === 0 ? "" : git(["hash-object", "--", ...untracked]).replaceAll("\n", " ");
  return createHash("sha256")
    .update(diff)
    .update("\0")
    .update(untracked.join("\0"))
    .update("\0")
    .update(contents)
    .digest("hex");
}

const stateDir = git(["rev-parse", "--git-path", "stop-check"]).trim();
const passedFile = join(stateDir, "passed");
const readState = (file: string): string =>
  existsSync(file) ? readFileSync(file, "utf8").trim() : "";

const { session_id: session } = stopInputSchema.parse(JSON.parse(readFileSync(0, "utf8")));
const attemptsFile = join(stateDir, `attempts-${session}`);
const changes = changesSinceHead();

if (changes !== undefined && changes !== readState(passedFile)) {
  const attempts = Number(readState(attemptsFile) || "0");
  if (attempts < MAX_ATTEMPTS) {
    const check = spawnSync("pnpm check", {
      shell: true,
      encoding: "utf8",
      maxBuffer: MAX_BUFFER_BYTES,
    });
    mkdirSync(stateDir, { recursive: true });
    if (check.status === 0) {
      writeFileSync(passedFile, changes);
      rmSync(attemptsFile, { force: true });
    } else {
      writeFileSync(attemptsFile, String(attempts + 1));
      const tail = `${check.stdout}${check.stderr}`.trimEnd().split("\n").slice(-TAIL_LINES);
      process.stderr.write(
        `${tail.join("\n")}\n\npnpm check failed on the uncommitted changes (attempt ${attempts + 1} of ${MAX_ATTEMPTS}). Fix the cause of each failure above, then finish.\n`,
      );
      process.exitCode = KEEP_WORKING;
    }
  }
}

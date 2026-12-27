import { join } from "node:path";
import { fork } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";

import { expect, test } from "vitest";

async function trial(...args: readonly string[]) {
  const child = fork(join(import.meta.dirname, "main.ts"), args, { execArgv: [], silent: true });
  if (child.stderr === null) throw new Error("Expected the kit's errors to be piped");
  const [stderr] = await Promise.all([text(child.stderr), once(child, "exit")]);
  return { stderr, exitCode: child.exitCode };
}

test.each([
  { given: "no --out", args: [], says: "Expected --out <directory>" },
  {
    given: "minutes that are no number",
    args: ["--out", "/dev/null/run", "--minutes", "abc"],
    says: "Expected --minutes <n>, a number above 0",
  },
  {
    given: "a trial it does not have",
    args: ["--out", "/dev/null/run", "--trial", "abc"],
    says: "Expected --trial commands or --trial sign-in",
  },
  { given: "an option it does not have", args: ["--modle", "x"], says: "Unknown option '--modle'" },
])("the kit names a wrong option without a stack trace: $given", async ({ args, says }) => {
  const { stderr, exitCode } = await trial(...args);

  expect(stderr).toContain(says);
  expect(stderr).not.toMatch(/^\s+at /mu);
  expect(exitCode).toBe(1);
});

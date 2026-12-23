import { fork } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { z } from "zod";

const manifestSchema = z.object({ bin: z.object({ podyard: z.string() }) });

/** Runs the binary that the `package.json` in `packageRoot` declares, as a process that gets only `env`. */
export async function runBinary(
  packageRoot: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  const manifest = await readFile(join(packageRoot, "package.json"), "utf8");
  const { bin } = manifestSchema.parse(JSON.parse(manifest));
  const child = fork(join(packageRoot, bin.podyard), args, { env, execArgv: [], silent: true });
  if (child.stdout === null || child.stderr === null) {
    throw new Error("Expected the binary's output to be piped");
  }
  const [stdout, stderr] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "exit"),
  ]);
  return { stdout, stderr, exitCode: child.exitCode };
}

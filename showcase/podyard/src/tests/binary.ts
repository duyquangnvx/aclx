import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { z } from "zod";

import { expectBuilt } from "./built.ts";

const manifestSchema = z.object({ bin: z.object({ podyard: z.string() }) });

async function started(
  packageRoot: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<ChildProcess> {
  await expectBuilt(packageRoot);
  const manifest = await readFile(join(packageRoot, "package.json"), "utf8");
  const { bin } = manifestSchema.parse(JSON.parse(manifest));
  const configuration = { PODYARD_CONFIG_DIR: join(packageRoot, "no-configuration") };
  return fork(join(packageRoot, bin.podyard), args, {
    env: { ...configuration, ...env },
    execArgv: [],
    silent: true,
  });
}

/** Runs the binary that the `package.json` in `packageRoot` declares, as a process that gets only `env` and has no Profiles. */
export async function runBinary(
  packageRoot: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  const child = await started(packageRoot, args, env);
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

/** Like `runBinary`, with a reader of stdout that is gone before the binary writes, as in `podyard … | jq` without a `jq`. */
export async function runBinaryUnread(
  packageRoot: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<{ readonly stderr: string; readonly exitCode: number | null }> {
  const child = await started(packageRoot, args, env);
  if (child.stdout === null || child.stderr === null) {
    throw new Error("Expected the binary's output to be piped");
  }
  child.stdout.destroy();
  const [stderr] = await Promise.all([text(child.stderr), once(child, "exit")]);
  return { stderr, exitCode: child.exitCode };
}

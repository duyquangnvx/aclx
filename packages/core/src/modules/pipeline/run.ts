import type { Cli } from "../definition/define.ts";
import { createRealHost } from "../host/real-host.ts";
import { runPipeline } from "./run-pipeline.ts";

/** Runs the CLI on the current process and sets `process.exitCode`. It ends the process itself in one case: something that a cancelled Run waited for did not end within the Grace period. */
export async function run(cli: Cli): Promise<void> {
  await runPipeline(cli, createRealHost());
}

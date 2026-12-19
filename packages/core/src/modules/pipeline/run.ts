import type { Cli } from "../definition/define.ts";
import { createRealHost } from "../host/real-host.ts";
import { runPipeline } from "./run-pipeline.ts";

/** Runs the CLI on the current process and sets `process.exitCode`; it never calls `process.exit`. */
export async function run(cli: Cli): Promise<void> {
  await runPipeline(cli, createRealHost());
}

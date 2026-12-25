import type { Cli } from "../definition/define.ts";
import { createRealHost } from "../host/real-host.ts";
import { runPipeline } from "./run-pipeline.ts";

/** Runs the CLI on the current process and sets `process.exitCode`. SIGINT and SIGTERM stop the Run, which then fails with `CANCELLED`. It ends the process itself only when the Run was stopped, by one of them or by `--timeout`, and something the Run waited for did not end within the Grace period. */
export async function run(cli: Cli): Promise<void> {
  const host = createRealHost();
  try {
    await runPipeline(cli, host);
  } catch (defect) {
    host.uncaught.restore();
    throw defect;
  }
}

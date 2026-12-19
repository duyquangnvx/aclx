import type { Cli } from "../definition/define.ts";
import type { Envelope } from "../envelope/envelope.ts";
import { runPipeline } from "../pipeline/run-pipeline.ts";
import { createFakeHost } from "./lib/fake-host.ts";

export type RunResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly envelope: Envelope;
  readonly thrown?: unknown;
};

export interface TestClient {
  run(argv: readonly string[]): Promise<RunResult>;
}

/** Runs a CLI in-process through the same pipeline as `run(cli)`, on a hermetic fake Host. */
export function testCli(cli: Cli): TestClient {
  let sequence = 0;
  const nextSequence = (): number => sequence++;
  return {
    run: async (argv) => {
      const host = createFakeHost(argv, nextSequence);
      const report = await runPipeline(cli, host);
      const result = {
        exitCode: host.exitCode(),
        stdout: host.stdoutText(),
        stderr: host.stderrText(),
        envelope: report.envelope,
      };
      return "thrown" in report ? { ...result, thrown: report.thrown } : result;
    },
  };
}

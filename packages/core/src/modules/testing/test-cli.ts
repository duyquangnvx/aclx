import type { Cli } from "../definition/define.ts";
import type { DiscoveryEnvelope, Envelope } from "../envelope/envelope.ts";
import type { FileRef } from "../workspace/workspace.ts";
import { runnerPackageRoot } from "../host/package-root.ts";
import { runPipeline } from "../pipeline/run-pipeline.ts";
import { createFakeHost } from "./lib/fake-host.ts";

export type RunResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

export type TestOptions = {
  readonly packageRoot?: string;
  readonly stdin?: string | Uint8Array;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
};

export interface TestClient {
  run(argv: readonly string[]): Promise<RunResult>;
}

/** Runs a CLI in-process through the same pipeline as `run(cli)`, on a hermetic fake Host. */
export function testCli(cli: Cli, options: TestOptions = {}): TestClient {
  const packageRoot = options.packageRoot ?? runnerPackageRoot();
  let sequence = 0;
  const nextSequence = (): number => sequence++;
  return {
    run: async (argv) => {
      const host = createFakeHost({
        argv,
        packageRoot,
        nextSequence,
        stdin: options.stdin ?? "",
        cwd: options.cwd ?? "/",
        env: options.env ?? {},
      });
      const report = await runPipeline(cli, host);
      const result = {
        exitCode: host.exitCode(),
        stdout: host.stdoutText(),
        stderr: host.stderrText(),
        envelope: report.envelope,
        artifacts: report.artifacts,
      };
      return "thrown" in report ? { ...result, thrown: report.thrown } : result;
    },
  };
}

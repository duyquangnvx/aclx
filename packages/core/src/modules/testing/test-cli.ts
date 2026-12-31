import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { renderInput, type RenderedCall } from "../binding/binding.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import { type Cli, loadedCommand } from "../definition/define.ts";
import type { InputPairChecks } from "../definition/input-export.ts";
import type { DiscoveryEnvelope, Envelope } from "../envelope/envelope.ts";
import type { FileRef } from "../workspace/workspace.ts";
import { runnerPackageRoot } from "../host/package-root.ts";
import { watchStrayOutput } from "../host/stray-output.ts";
import { runPipeline } from "../pipeline/run-pipeline.ts";
import { createFakeHost, FIXED_TIME, type Interrupts } from "./fake-host.ts";
import type {
  CommandEnvelope,
  CommandPath,
  ExactFlags,
  InputArgs,
  ReplacementFactory,
  RunFlags,
} from "./lib/typed.ts";

export type { RunFlags };

type Result<E> = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly envelope: E;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

export type RunResult = Result<Envelope | DiscoveryEnvelope | null>;

/** A typed run's result; `R` is whether the run passed `dryRun`, `boolean` when that is only known at runtime. */
export type CommandResult<P extends CommandPath, R extends boolean = false> = Result<
  CommandEnvelope<P, R>
>;

export type RunOptions = {
  readonly stdin?: string | Uint8Array;
  readonly cwd?: string;
  readonly home?: string;
  readonly tmpdir?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly now?: number;
  readonly tty?: boolean;
  readonly deps?: ReplacementFactory;
  readonly interrupts?: Interrupts;
};

/** A typed run's options: the Run's own, plus the Framework flags the command offers. */
export type TypedRunOptions<P, F, R extends boolean = boolean> = RunOptions & {
  readonly flags?: ExactFlags<P, F> & { readonly dryRun?: R };
};

export type TestOptions = RunOptions & {
  readonly packageRoot?: string;
};

export interface TestClient extends AsyncDisposable {
  readonly run: {
    (argv: readonly string[], options?: RunOptions): Promise<RunResult>;
    <P extends CommandPath, F extends RunFlags<P> = RunFlags<P>, R extends boolean = false>(
      path: P,
      ...rest: InputArgs<NoInfer<P>, TypedRunOptions<NoInfer<P>, F, R>>
    ): Promise<CommandResult<P, R>>;
  };
}

type Call = { readonly rendered: RenderedCall; readonly options: RunOptions };

type FlagOptions = RunOptions & { readonly flags?: Readonly<Record<string, unknown>> };

async function renderTyped(
  cli: Cli,
  path: string,
  input: Readonly<Record<string, unknown>>,
  flags: Readonly<Record<string, unknown>> | undefined,
): Promise<RenderedCall> {
  const words = path.split(" ");
  const resolution = resolveCommand(cli.commands, words);
  if (resolution.kind === "unknown") {
    throw new TypeError(`testCli: expected a Command path of the CLI '${cli.name}', got '${path}'`);
  }
  const command = loadedCommand(path, (await resolution.load()).default);
  return renderInput(command.input ?? {}, command.cli, words, input, flags);
}

const WORKSPACE_PREFIX = "aclx-test-";
const TEMPORARY_PREFIX = "aclx-test-tmp-";
const REMOVE_RETRIES = 5;

/** Runs a CLI in-process through the same pipeline as `run(cli)`, on a hermetic fake Host. Its working directory, its home directory inside it, and the directory it gives the Run as the OS temporary directory, are fresh paths in the real one, created only by what first writes into them and removed when the client is disposed. A typed run renders its input to argv first, as an agent would type it. A run rejects with the Stray output of code that it calls, since the real CLI would not answer with a failure for that. */
export function testCli<const T extends Cli>(
  cli: T & InputPairChecks<T["commands"]>,
  options: TestOptions = {},
): TestClient {
  const packageRoot = options.packageRoot ?? runnerPackageRoot();
  let sequence = 0;
  const nextSequence = (): number => sequence++;
  const workspace = join(tmpdir(), `${WORKSPACE_PREFIX}${randomUUID()}`);
  const temporary = join(tmpdir(), `${TEMPORARY_PREFIX}${randomUUID()}`);
  const execute = async ({ rendered, options: perRun }: Call): Promise<RunResult> => {
    const stdin = perRun.stdin ?? options.stdin;
    if (rendered.stdin !== null && stdin !== undefined) {
      throw new TypeError(
        "testCli: this input renders as --input - with the document on stdin, so the run cannot also take the stdin option",
      );
    }
    const host = createFakeHost({
      argv: rendered.argv,
      packageRoot,
      nextSequence,
      stdin: rendered.stdin ?? stdin ?? "",
      cwd: perRun.cwd ?? options.cwd ?? workspace,
      tmpdir: perRun.tmpdir ?? options.tmpdir ?? temporary,
      home: perRun.home ?? options.home ?? join(workspace, "home"),
      env: perRun.env ?? options.env ?? {},
      now: perRun.now ?? options.now ?? FIXED_TIME,
      tty: perRun.tty ?? options.tty ?? false,
      interrupts: perRun.interrupts ?? options.interrupts,
    });
    const factory = perRun.deps ?? options.deps;
    const target: Cli =
      factory === undefined
        ? cli
        : {
            ...cli,
            deps: { errors: cli.deps?.errors ?? [], load: async () => ({ default: factory }) },
          };
    const report = await runPipeline(target, host);
    const result = {
      exitCode: host.exitCode(),
      stdout: host.stdoutText(),
      stderr: host.stderrText(),
      envelope: report.envelope,
      artifacts: report.artifacts,
    };
    return "thrown" in report ? { ...result, thrown: report.thrown } : result;
  };
  const runUnwatched = async (
    target: readonly string[] | string,
    second?: RunOptions | Readonly<Record<string, unknown>>,
    third?: FlagOptions,
  ): Promise<RunResult> => {
    if (typeof target !== "string") {
      return execute({ rendered: { argv: target, stdin: null }, options: second ?? {} });
    }
    const rendered = await renderTyped(cli, target, second ?? {}, third?.flags);
    return execute({ rendered, options: third ?? {} });
  };
  const run = async (...call: Parameters<typeof runUnwatched>): Promise<RunResult> => {
    const { value: result, stray } = await watchStrayOutput(async () => runUnwatched(...call));
    if (stray === null) return result;
    if ("thrown" in result) stray.cause = result.thrown;
    throw stray;
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A typed run's result type comes from the command's declaration, which the pipeline's untyped result cannot prove.
  return {
    run,
    [Symbol.asyncDispose]: async () => {
      await rm(workspace, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
      await rm(temporary, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
    },
  } as TestClient;
}

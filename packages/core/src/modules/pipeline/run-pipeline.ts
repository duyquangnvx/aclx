import { inspect } from "node:util";

import { type Bound, bindInput, type DeliveryMode } from "../binding/binding.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import type { Cli, Execution, LoadedCommand } from "../definition/define.ts";
import { discover, findDiscoveryFlag } from "../discovery/discovery.ts";
import {
  type CatalogError,
  defaultMessageOf,
  deriveStrategy,
  mayHaveApplied,
  type Outcome,
} from "../envelope/catalog.ts";
import {
  catalogError,
  type DiscoveryEnvelope,
  type Envelope,
  invalidInput,
  SUCCESS_EXIT_CODE,
  writeEnvelope,
} from "../envelope/envelope.ts";
import { type Failed, isFailed } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";
import { isContent } from "../schema/content.ts";
import {
  type Delivery,
  deliverContent,
  type DeliveryOptions,
  writable,
} from "../schema/deliver.ts";
import { valueText } from "../schema/value-path.ts";
import { type Budget, DEFAULT_OUTPUT_BUDGET, keepOversized, sizeOf } from "./lib/budget.ts";
import {
  type Destination,
  errorCode,
  type FileRef,
  openCallerFile,
  openWorkspace,
  refFile,
} from "../workspace/workspace.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

type Settled =
  | {
      readonly ok: true;
      readonly printed: false;
      readonly data: unknown;
      readonly artifacts: readonly FileRef[];
      readonly budget: Budget | null;
    }
  | { readonly ok: true; readonly printed: true; readonly artifacts: readonly FileRef[] }
  | { readonly ok: false; readonly error: CatalogError; readonly artifacts?: readonly FileRef[] }
  | {
      readonly ok: false;
      readonly error: CatalogError;
      readonly thrown: unknown;
      readonly debug: boolean;
      readonly artifacts?: readonly FileRef[];
    };

const DEBUG_FLAG = "--debug";
const END_OF_FLAGS = "--";

function internal(
  path: string,
  outcome: Outcome,
  execution: Execution | undefined,
  thrown: unknown,
  debug: boolean,
): Settled {
  const error = catalogError({
    code: "INTERNAL",
    message: `Unexpected error in ${path}`,
    outcome,
    strategy: deriveStrategy("INTERNAL", outcome, execution),
    details: null,
  });
  return { ok: false, error, thrown, debug };
}

function thrownOutcome(execution: Execution): Outcome {
  return execution.effect === "read" ? "not_applied" : "unknown";
}

function succeededOutcome(execution: Execution): Outcome {
  return execution.effect === "read" ? "not_applied" : "applied";
}

function misuseOf(command: LoadedCommand, failed: Failed): string | null {
  const { code, outcome, strategy } = failed;
  const { effect, idempotency } = command.execution;
  if (!command.errors.includes(code)) {
    return `fail('${code}') needs '${code}' in the command's errors`;
  }
  if (effect === "read" && mayHaveApplied(outcome)) {
    return `fail('${code}') on a read command cannot report outcome '${outcome}'`;
  }
  if (strategy === "retry" && mayHaveApplied(outcome) && idempotency !== "natural") {
    return `fail('${code}') cannot advise retry after outcome '${outcome}' unless idempotency is natural`;
  }
  return null;
}

function declaredFailure(
  path: string,
  command: LoadedCommand,
  failed: Failed,
  debug: boolean,
): Settled {
  const misuse = misuseOf(command, failed);
  if (misuse !== null) {
    return internal(
      path,
      thrownOutcome(command.execution),
      command.execution,
      new TypeError(misuse),
      debug,
    );
  }
  const { code, details, message, outcome, strategy } = failed;
  const error = catalogError({
    code,
    message: message ?? defaultMessageOf(code),
    outcome,
    strategy: strategy ?? deriveStrategy(code, outcome, command.execution),
    details,
  });
  return { ok: false, error };
}

type Delivered = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly path: string;
  readonly command: LoadedCommand;
  readonly debug: boolean;
  readonly mode: DeliveryMode;
};

function settleDelivered(run: Delivered, data: unknown, artifacts: readonly FileRef[]): Settled {
  const { cli, host, path, command, debug, mode } = run;
  if (mode.kind !== "value") {
    const budget =
      mode.kind === "envelope"
        ? { limit: cli.outputBudget ?? DEFAULT_OUTPUT_BUDGET, execution: command.execution }
        : null;
    return { ok: true, printed: false, data, artifacts, budget };
  }
  let text: string | null;
  try {
    text = valueText(JSON.parse(JSON.stringify(data)), mode.path);
  } catch (thrown) {
    return internal(path, succeededOutcome(command.execution), command.execution, thrown, debug);
  }
  if (text !== null) host.stdout.write(`${text}\n`);
  return { ok: true, printed: true, artifacts };
}

function destinationOf(run: Delivered): {
  readonly destination: Destination;
  readonly references: DeliveryOptions["references"];
  readonly named: (name: string) => string;
} {
  const { cli, host, runId, mode } = run;
  if (mode.kind === "file") {
    return {
      destination: openCallerFile(mode.path, runId),
      references: "copy",
      named: () => `--output ${mode.path}`,
    };
  }
  return {
    destination: openWorkspace({ cliName: cli.name, env: host.env, cwd: host.cwd, runId }),
    references: "keep",
    named: (name) => `the Artifact '${name}'`,
  };
}

function chunkBytes(chunk: unknown): string | Uint8Array {
  if (typeof chunk === "string" || chunk instanceof Uint8Array) return chunk;
  throw new TypeError("--output - expected the stream to yield bytes or text");
}

async function writeToStdout(run: Delivered, data: unknown): Promise<Settled> {
  const { host, path, command, debug } = run;
  try {
    if (!isContent(data)) throw new TypeError("--output - expected the output to be Content");
    const written = writable(data);
    if (written instanceof Uint8Array) host.stdout.write(written);
    else for await (const chunk of written) host.stdout.write(chunkBytes(chunk));
  } catch (thrown) {
    return internal(path, succeededOutcome(command.execution), command.execution, thrown, debug);
  }
  return { ok: true, printed: true, artifacts: [] };
}

async function deliver(run: Delivered, data: unknown): Promise<Settled> {
  const { path, command, debug, mode } = run;
  if (mode.kind === "stdout") return writeToStdout(run, data);
  const { destination, references, named } = destinationOf(run);
  const fallbackName = path.replaceAll(" ", "-");
  const outcome = succeededOutcome(command.execution);
  let delivered: Delivery;
  try {
    delivered = await deliverContent(command.output, data, {
      destination,
      fallbackName,
      references,
    });
  } catch (thrown) {
    return internal(path, outcome, command.execution, thrown, debug);
  }
  if (delivered.ok) {
    const artifacts = mode.kind === "file" ? [] : delivered.artifacts;
    return settleDelivered(run, delivered.data, artifacts);
  }
  if (delivered.failure === "content_failed") {
    return internal(path, outcome, command.execution, delivered.cause, debug);
  }
  const code = errorCode(delivered.cause);
  const error = catalogError({
    code: "ARTIFACT_WRITE_FAILED",
    message: `Could not write ${named(delivered.name)}${code === undefined ? "" : ` (${code})`}`,
    outcome,
    strategy: deriveStrategy("ARTIFACT_WRITE_FAILED", outcome, command.execution),
    details: null,
  });
  return { ok: false, error, artifacts: mode.kind === "file" ? [] : delivered.artifacts };
}

async function execute(cli: Cli, host: Host, runId: string): Promise<Settled> {
  const resolution = resolveCommand(cli.commands, host.argv);
  if (resolution.kind === "unknown") {
    const error = catalogError({
      code: "UNKNOWN_COMMAND",
      message: resolution.message,
      outcome: "not_started",
      strategy: deriveStrategy("UNKNOWN_COMMAND", "not_started", undefined),
      details: { candidates: resolution.candidates },
    });
    return { ok: false, error };
  }
  const { path } = resolution;
  let command: LoadedCommand;
  let bound: Bound;
  try {
    ({ default: command } = await resolution.load());
    bound = await bindInput(command, resolution.rest, host);
  } catch (thrown) {
    return internal(path, "not_started", undefined, thrown, debugWithoutBinding(resolution.rest));
  }
  const { debug } = bound.framework;
  if (!bound.ok) return { ok: false, error: invalidInput(path, bound.issues) };
  let returned: unknown;
  try {
    returned = await command.run({
      input: bound.input,
      artifacts: { ref: async (file) => refFile(file, host.cwd) },
    });
  } catch (thrown) {
    return internal(path, thrownOutcome(command.execution), command.execution, thrown, debug);
  }
  if (isFailed(returned)) return declaredFailure(path, command, returned, debug);
  const parsed = command.output.safeParse(returned);
  if (parsed.success) {
    return deliver({ cli, host, runId, path, command, debug, mode: bound.mode }, parsed.data);
  }
  return internal(
    path,
    succeededOutcome(command.execution),
    command.execution,
    parsed.error,
    debug,
  );
}

function debugWithoutBinding(argv: readonly string[]): boolean {
  const end = argv.indexOf(END_OF_FLAGS);
  return (end === -1 ? argv : argv.slice(0, end)).includes(DEBUG_FLAG);
}

/** Runs one CLI invocation on a Host, writes its Envelope and sets the exit code. */
export async function runPipeline(cli: Cli, host: Host): Promise<RunReport> {
  const flag = findDiscoveryFlag(host.argv);
  if (flag !== undefined) return { ...discover(flag, cli, host), artifacts: [] };
  const startedAt = host.now();
  const runId = host.runId();
  const settled = await execute(cli, host, runId);
  const meta = { runId, durationMs: host.now() - startedAt, warnings: [] };
  const artifacts = settled.artifacts ?? [];
  if (settled.ok && settled.printed) {
    host.setExitCode(SUCCESS_EXIT_CODE);
    return { envelope: null, artifacts };
  }
  if (settled.ok) {
    const envelope: Envelope = { ok: true, data: settled.data, meta };
    const line = `${JSON.stringify(envelope)}\n`;
    const { budget } = settled;
    if (budget === null || sizeOf(line) <= budget.limit) {
      writeEnvelope(envelope, host);
      return { envelope, artifacts };
    }
    const workspace = { cliName: cli.name, env: host.env, cwd: host.cwd, runId };
    const outcome = succeededOutcome(budget.execution);
    const kept = await keepOversized(line, budget, outcome, workspace, artifacts);
    const failure: Envelope = { ok: false, error: kept.error, meta };
    writeEnvelope(failure, host);
    return { envelope: failure, artifacts: kept.artifacts };
  }
  const envelope: Envelope = { ok: false, error: settled.error, meta };
  if (!("thrown" in settled)) {
    writeEnvelope(envelope, host);
    return { envelope, artifacts };
  }
  if (settled.debug) host.stderr.write(`${inspect(settled.thrown)}\n`);
  writeEnvelope(envelope, host);
  return { envelope, artifacts, thrown: settled.thrown };
}

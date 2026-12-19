import { inspect } from "node:util";

import { z } from "zod";

import {
  type Bound,
  bindInput,
  type DeliveryMode,
  type IdempotencyKey,
} from "../binding/binding.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import type { Cli, LoadedCommand } from "../definition/define.ts";
import type { DepsDeclaration, HostView } from "../definition/deps.ts";
import { discover, findDiscoveryFlag } from "../discovery/discovery.ts";
import {
  type CatalogError,
  type DeclaredEffect,
  defaultMessageOf,
  type ErrorCode,
  deriveStrategy,
  mayHaveApplied,
  type Outcome,
  type RecoveryStrategy,
} from "../envelope/catalog.ts";
import {
  catalogError,
  type DiscoveryEnvelope,
  type Envelope,
  invalidInput,
  SUCCESS_EXIT_CODE,
  type Warning,
  writeEnvelope,
} from "../envelope/envelope.ts";
import { type Failed, isFailed } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";
import { isContent, writable } from "../schema/content.ts";
import { type Delivery, deliverContent, type DeliveryOptions } from "../schema/deliver.ts";
import { resourceTypeOf } from "../schema/resource.ts";
import { valueText } from "../schema/value-path.ts";
import {
  type Destination,
  errorCode,
  type FileRef,
  openCallerFile,
  openWorkspace,
  refFile,
} from "../workspace/workspace.ts";
import { type Budget, DEFAULT_OUTPUT_BUDGET, keepOversized, sizeOf } from "./lib/budget.ts";
import { appDirs } from "../workspace/dirs.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

type Settled =
  | {
      readonly ok: true;
      readonly printed: false;
      readonly result: { readonly data: unknown } | { readonly plan: unknown };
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
const APP_WARNING = "APP_WARNING";
const DISPOSE_FAILED: Warning = {
  code: "DISPOSE_FAILED",
  message: "Disposing the Dependencies failed",
};
const END_OF_FLAGS = "--";

type Running = {
  readonly path: string;
  readonly command: LoadedCommand;
  readonly keyGiven: boolean;
  readonly idempotencyKey: IdempotencyKey | undefined;
  readonly debug: boolean;
};

function internal(
  path: string,
  outcome: Outcome,
  strategy: RecoveryStrategy,
  thrown: unknown,
  debug: boolean,
): Settled {
  const error = catalogError({
    code: "INTERNAL",
    message: `Unexpected error in ${path}`,
    outcome,
    strategy,
    details: null,
  });
  return { ok: false, error, thrown, debug };
}

function strategyOf(running: Running, code: ErrorCode, outcome: Outcome): RecoveryStrategy {
  return deriveStrategy(code, outcome, running.command.execution, running.keyGiven);
}

function fault(running: Running, outcome: Outcome, thrown: unknown): Settled {
  const strategy = strategyOf(running, "INTERNAL", outcome);
  return internal(running.path, outcome, strategy, thrown, running.debug);
}

function thrownOutcome(execution: DeclaredEffect): Outcome {
  return execution.effect === "read" ? "not_applied" : "unknown";
}

function succeededOutcome(execution: DeclaredEffect): Outcome {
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

function declaredFailure(running: Running, failed: Failed): Settled {
  const misuse = misuseOf(running.command, failed);
  if (misuse !== null) {
    return fault(running, thrownOutcome(running.command.execution), new TypeError(misuse));
  }
  const { code, details, message, outcome, strategy } = failed;
  const error = catalogError({
    code,
    message: message ?? defaultMessageOf(code),
    outcome,
    strategy: strategy ?? strategyOf(running, code, outcome),
    details,
  });
  return { ok: false, error };
}

function needsConfirmation(
  command: LoadedCommand,
  input: Readonly<Record<string, unknown>>,
): boolean {
  const { execution } = command;
  if (execution.effect === "read") return false;
  const { confirm = execution.effect === "destructive" } = execution;
  return typeof confirm === "boolean" ? confirm : confirm(input);
}

function confirmationRequired(path: string, command: LoadedCommand): CatalogError {
  const preview = command.plan === undefined ? "" : "; pass --dry-run to preview what it would do";
  return catalogError({
    code: "CONFIRMATION_REQUIRED",
    message: `${path} needs --yes${preview}`,
    outcome: "not_started",
    strategy: deriveStrategy("CONFIRMATION_REQUIRED", "not_started", undefined),
    details: null,
  });
}

type Delivered = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly running: Running;
  readonly mode: DeliveryMode;
};

function settleDelivered(run: Delivered, data: unknown, artifacts: readonly FileRef[]): Settled {
  const { cli, host, running, mode } = run;
  const { command, keyGiven } = running;
  if (mode.kind !== "value") {
    const budget =
      mode.kind === "envelope"
        ? {
            limit: cli.outputBudget ?? DEFAULT_OUTPUT_BUDGET,
            execution: command.execution,
            keyGiven,
          }
        : null;
    return { ok: true, printed: false, result: { data }, artifacts, budget };
  }
  let text: string | null;
  try {
    text = valueText(JSON.parse(JSON.stringify(data)), mode.path);
  } catch (thrown) {
    return fault(running, succeededOutcome(command.execution), thrown);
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
  const { host, running } = run;
  try {
    if (!isContent(data)) throw new TypeError("--output - expected the output to be Content");
    const written = writable(data);
    if (written instanceof Uint8Array) host.stdout.write(written);
    else for await (const chunk of written) host.stdout.write(chunkBytes(chunk));
  } catch (thrown) {
    return fault(running, succeededOutcome(running.command.execution), thrown);
  }
  return { ok: true, printed: true, artifacts: [] };
}

async function deliver(run: Delivered, data: unknown): Promise<Settled> {
  const { running, mode } = run;
  if (mode.kind === "stdout") return writeToStdout(run, data);
  const { path, command } = running;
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
    return fault(running, outcome, thrown);
  }
  if (delivered.ok) {
    return settleDelivered(run, delivered.data, mode.kind === "file" ? [] : delivered.artifacts);
  }
  if (delivered.failure === "content_failed") return fault(running, outcome, delivered.cause);
  const artifacts = mode.kind === "file" ? [] : delivered.artifacts;
  const code = errorCode(delivered.cause);
  const error = catalogError({
    code: "ARTIFACT_WRITE_FAILED",
    message: `Could not write ${named(delivered.name)}${code === undefined ? "" : ` (${code})`}`,
    outcome,
    strategy: strategyOf(running, "ARTIFACT_WRITE_FAILED", outcome),
    details: null,
  });
  return { ok: false, error, artifacts };
}

async function execute(
  cli: Cli,
  host: Host,
  runId: string,
  report: (warning: Warning) => void,
): Promise<Settled> {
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
    bound = await bindInput(
      command,
      resolution.rest,
      {
        dryRun: command.plan !== undefined,
        idempotencyKey: command.execution.idempotency === "keyed",
        output: resourceTypeOf(command.output) !== undefined,
      },
      host,
    );
  } catch (thrown) {
    const strategy = deriveStrategy("INTERNAL", "not_started", undefined);
    return internal(path, "not_started", strategy, thrown, debugWithoutBinding(resolution.rest));
  }
  if (!bound.ok) return { ok: false, error: invalidInput(path, bound.issues) };
  const { debug, dryRun, yes, idempotencyKey } = bound.framework;
  const running: Running = {
    path,
    command,
    keyGiven: idempotencyKey !== undefined,
    idempotencyKey,
    debug,
  };
  if (!dryRun) {
    let needed: boolean;
    try {
      needed = needsConfirmation(command, bound.input);
    } catch (thrown) {
      return fault(running, "not_started", thrown);
    }
    if (needed && !yes) return { ok: false, error: confirmationRequired(path, command) };
  }
  const warn = (message: string): void => {
    report({ code: APP_WARNING, message });
  };
  const { env, cwd, home, platform } = host;
  const dirs = appDirs({ cliName: cli.name, env, cwd, home, platform });
  const view: HostView = { env, cwd, dirs, warn };
  const handling: Handling = { cli, host, runId, running, dryRun, mode: bound.mode };
  const base = {
    input: bound.input,
    artifacts: { ref: async (file: string) => refFile(file, host.cwd) },
    warn,
    dirs,
  };
  if (cli.deps === undefined) return callHandlers(handling, base);
  const built = await buildDeps(cli.deps, running, host, view);
  if (!built.ok) return built.settled;
  try {
    return await callHandlers(handling, { ...base, deps: built.deps });
  } finally {
    const failed = await disposeDeps(built.deps, host);
    if (failed !== null) report(failed);
  }
}

type Built =
  | { readonly ok: true; readonly deps: unknown }
  | { readonly ok: false; readonly settled: Settled };

async function buildDeps(
  declaration: DepsDeclaration,
  running: Running,
  host: Host,
  view: HostView,
): Promise<Built> {
  let deps: unknown;
  try {
    const { default: factory } = await declaration.load();
    deps = await host.runHandler(async () => factory(view));
  } catch (thrown) {
    return { ok: false, settled: fault(running, "not_started", thrown) };
  }
  if (!isFailed(deps)) return { ok: true, deps };
  return { ok: false, settled: factoryFailure(declaration, running, deps) };
}

function factoryFailure(declaration: DepsDeclaration, running: Running, failed: Failed): Settled {
  const { code, details, message, strategy } = failed;
  if (!(declaration.errors ?? []).includes(code)) {
    const misuse = `fail('${code}') in the Dependencies factory needs '${code}' in defineCli's deps.errors`;
    return fault(running, "not_started", new TypeError(misuse));
  }
  const error = catalogError({
    code,
    message: message ?? defaultMessageOf(code),
    outcome: "not_started",
    strategy: strategy ?? strategyOf(running, code, "not_started"),
    details,
  });
  return { ok: false, error };
}

async function disposeDeps(deps: unknown, host: Host): Promise<Warning | null> {
  if ((typeof deps !== "object" && typeof deps !== "function") || deps === null) return null;
  if (!(Symbol.asyncDispose in deps)) return null;
  const dispose: unknown = deps[Symbol.asyncDispose];
  try {
    await host.runHandler(async () => {
      if (typeof dispose !== "function") {
        throw new TypeError("Expected the Dependencies' [Symbol.asyncDispose] to be a function");
      }
      await dispose.call(deps);
    });
  } catch {
    return DISPOSE_FAILED;
  }
  return null;
}

type Handling = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly running: Running;
  readonly dryRun: boolean;
  readonly mode: DeliveryMode;
};

type HandlerArgs = Parameters<LoadedCommand["run"]>[0];

async function callHandlers(handling: Handling, base: HandlerArgs): Promise<Settled> {
  const { cli, host, runId, running, dryRun, mode } = handling;
  const { command } = running;
  const args =
    command.execution.idempotency === "keyed"
      ? { ...base, idempotencyKey: running.idempotencyKey }
      : base;
  let runArgs: HandlerArgs = args;
  if (command.plan !== undefined) {
    let plan: unknown;
    try {
      plan = await host.runHandler(async () => command.plan?.(args));
    } catch (thrown) {
      return fault(running, "not_applied", thrown);
    }
    if (dryRun) return { ok: true, printed: false, result: { plan }, artifacts: [], budget: null };
    runArgs = { ...args, plan };
  }
  let returned: unknown;
  try {
    returned = await host.runHandler(() => command.run(runArgs));
  } catch (thrown) {
    return fault(running, thrownOutcome(command.execution), thrown);
  }
  if (isFailed(returned)) return declaredFailure(running, returned);
  const parsed = z.safeParse(command.output, returned);
  if (parsed.success) {
    return deliver({ cli, host, runId, running, mode }, parsed.data);
  }
  return fault(running, succeededOutcome(command.execution), parsed.error);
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
  const warnings: Warning[] = [];
  const settled = await execute(cli, host, runId, (warning) => {
    warnings.push(warning);
  });
  const meta = { runId, durationMs: host.now() - startedAt, warnings: [...warnings] };
  const artifacts = settled.artifacts ?? [];
  if (settled.ok && settled.printed) {
    host.setExitCode(SUCCESS_EXIT_CODE);
    return { envelope: null, artifacts };
  }
  if (settled.ok) {
    const envelope: Envelope = { ok: true, ...settled.result, meta };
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

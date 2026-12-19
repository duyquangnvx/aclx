import { inspect } from "node:util";

import { type Bound, bindInput, type IdempotencyKey } from "../binding/binding.ts";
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
  type Warning,
  writeEnvelope,
} from "../envelope/envelope.ts";
import { type Failed, isFailed } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";
import { type Delivery, deliverContent } from "../schema/deliver.ts";
import { appDirs } from "../workspace/dirs.ts";
import { errorCode, type FileRef, openWorkspace, refFile } from "../workspace/workspace.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

type Settled =
  | {
      readonly ok: true;
      readonly result: { readonly data: unknown } | { readonly plan: unknown };
      readonly artifacts?: readonly FileRef[];
    }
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
};

async function deliver(run: Delivered, data: unknown): Promise<Settled> {
  const { cli, host, runId, running } = run;
  const { path, command } = running;
  const workspace = openWorkspace({ cliName: cli.name, env: host.env, cwd: host.cwd, runId });
  const fallbackName = path.replaceAll(" ", "-");
  const outcome = succeededOutcome(command.execution);
  let delivered: Delivery;
  try {
    delivered = await deliverContent(command.output, data, { workspace, fallbackName });
  } catch (thrown) {
    return fault(running, outcome, thrown);
  }
  if (delivered.ok)
    return { ok: true, result: { data: delivered.data }, artifacts: delivered.artifacts };
  if (delivered.failure === "content_failed") return fault(running, outcome, delivered.cause);
  const code = errorCode(delivered.cause);
  const error = catalogError({
    code: "ARTIFACT_WRITE_FAILED",
    message: `Could not write the Artifact '${delivered.name}'${code === undefined ? "" : ` (${code})`}`,
    outcome,
    strategy: strategyOf(running, "ARTIFACT_WRITE_FAILED", outcome),
    details: null,
  });
  return { ok: false, error, artifacts: delivered.artifacts };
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
      command.input ?? {},
      command.cli,
      resolution.rest,
      {
        dryRun: command.plan !== undefined,
        idempotencyKey: command.execution.idempotency === "keyed",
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
  const handling: Handling = { cli, host, runId, running, dryRun };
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
};

type HandlerArgs = Parameters<LoadedCommand["run"]>[0];

async function callHandlers(handling: Handling, base: HandlerArgs): Promise<Settled> {
  const { cli, host, runId, running, dryRun } = handling;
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
    if (dryRun) return { ok: true, result: { plan } };
    runArgs = { ...args, plan };
  }
  let returned: unknown;
  try {
    returned = await host.runHandler(() => command.run(runArgs));
  } catch (thrown) {
    return fault(running, thrownOutcome(command.execution), thrown);
  }
  if (isFailed(returned)) return declaredFailure(running, returned);
  const parsed = command.output.safeParse(returned);
  if (parsed.success) return deliver({ cli, host, runId, running }, parsed.data);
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
  if (settled.ok) {
    const envelope: Envelope = { ok: true, ...settled.result, meta };
    writeEnvelope(envelope, host);
    return { envelope, artifacts };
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

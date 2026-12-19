import { inspect } from "node:util";

import { type Bound, bindInput } from "../binding/binding.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import type { Cli, LoadedCommand } from "../definition/define.ts";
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
  writeEnvelope,
} from "../envelope/envelope.ts";
import { type Failed, isFailed } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly thrown?: unknown;
};

type Settled =
  | { readonly ok: true; readonly result: { readonly data: unknown } | { readonly plan: unknown } }
  | { readonly ok: false; readonly error: CatalogError }
  | {
      readonly ok: false;
      readonly error: CatalogError;
      readonly thrown: unknown;
      readonly debug: boolean;
    };

const DEBUG_FLAG = "--debug";
const END_OF_FLAGS = "--";

type Running = {
  readonly path: string;
  readonly command: LoadedCommand;
  readonly keyGiven: boolean;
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

async function execute(cli: Cli, host: Host): Promise<Settled> {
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
  const running: Running = { path, command, keyGiven: idempotencyKey !== undefined, debug };
  if (!dryRun) {
    let needed: boolean;
    try {
      needed = needsConfirmation(command, bound.input);
    } catch (thrown) {
      return fault(running, "not_started", thrown);
    }
    if (needed && !yes) return { ok: false, error: confirmationRequired(path, command) };
  }
  const args =
    command.execution.idempotency === "keyed"
      ? { input: bound.input, idempotencyKey }
      : { input: bound.input };
  let runArgs: Parameters<LoadedCommand["run"]>[0] = args;
  if (command.plan !== undefined) {
    let plan: unknown;
    try {
      plan = await command.plan(args);
    } catch (thrown) {
      return fault(running, "not_applied", thrown);
    }
    if (dryRun) return { ok: true, result: { plan } };
    runArgs = { ...args, plan };
  }
  let returned: unknown;
  try {
    returned = await command.run(runArgs);
  } catch (thrown) {
    return fault(running, thrownOutcome(command.execution), thrown);
  }
  if (isFailed(returned)) return declaredFailure(running, returned);
  const parsed = command.output.safeParse(returned);
  if (parsed.success) return { ok: true, result: { data: parsed.data } };
  return fault(running, succeededOutcome(command.execution), parsed.error);
}

function debugWithoutBinding(argv: readonly string[]): boolean {
  const end = argv.indexOf(END_OF_FLAGS);
  return (end === -1 ? argv : argv.slice(0, end)).includes(DEBUG_FLAG);
}

/** Runs one CLI invocation on a Host, writes its Envelope and sets the exit code. */
export async function runPipeline(cli: Cli, host: Host): Promise<RunReport> {
  const flag = findDiscoveryFlag(host.argv);
  if (flag !== undefined) return discover(flag, cli, host);
  const startedAt = host.now();
  const runId = host.runId();
  const settled = await execute(cli, host);
  const meta = { runId, durationMs: host.now() - startedAt, warnings: [] };
  if (settled.ok) {
    const envelope: Envelope = { ok: true, ...settled.result, meta };
    writeEnvelope(envelope, host);
    return { envelope };
  }
  const envelope: Envelope = { ok: false, error: settled.error, meta };
  if (!("thrown" in settled)) {
    writeEnvelope(envelope, host);
    return { envelope };
  }
  if (settled.debug) host.stderr.write(`${inspect(settled.thrown)}\n`);
  writeEnvelope(envelope, host);
  return { envelope, thrown: settled.thrown };
}

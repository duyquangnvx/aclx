import { inspect } from "node:util";

import { z } from "zod";

import {
  type Bound,
  bindInput,
  type DeliveryMode,
  type IdempotencyKey,
  type Listing,
} from "../binding/binding.ts";
import { END_OF_FLAGS } from "../binding/reserved.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import { SELF, selfCommands } from "../command-tree/self.ts";
import { type Cli, type LoadedCommand, loadedCommand } from "../definition/define.ts";
import type { HostView } from "../definition/deps.ts";
import { discover, findDiscoveryFlag } from "../discovery/discovery.ts";
import {
  type CatalogError,
  type DeclaredEffect,
  defaultMessageOf,
  type ErrorCode,
  deriveStrategy,
  type Outcome,
  type RecoveryStrategy,
} from "../envelope/catalog.ts";
import {
  catalogError,
  type CollectionMeta,
  type DiscoveryEnvelope,
  type Envelope,
  invalidInput,
  SUCCESS_EXIT_CODE,
  type Warning,
  writeEnvelope,
} from "../envelope/envelope.ts";
import { type Failed, isFailed } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";
import { misuseOf } from "./lib/misuse.ts";
import { droppedSuggestion, renderSuggestion } from "./lib/suggest.ts";
import { type CollectionSpec, collectionOf } from "../schema/collection.ts";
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
import { appDirs } from "../workspace/dirs.ts";
import { type Budget, DEFAULT_OUTPUT_BUDGET, keepOversized, sizeOf } from "./lib/budget.ts";
import { jsonLines, type Keep, type Listed, walkPages } from "./lib/pages.ts";
import { withSpool } from "./lib/spool.ts";
import { confirmationRequired, needsConfirmation } from "./lib/confirmation.ts";
import { type Built, buildDeps, disposeDeps } from "./lib/dependencies.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

type Settled =
  | {
      readonly kind: "success";
      readonly result: { readonly data: unknown } | { readonly plan: unknown };
      readonly meta?: CollectionMeta;
      readonly artifacts: readonly FileRef[];
      readonly budget: Budget | null;
    }
  | {
      readonly kind: "printed";
      readonly artifacts: readonly FileRef[];
      readonly verbose: boolean;
    }
  | {
      readonly kind: "failure";
      readonly error: CatalogError;
      readonly artifacts?: readonly FileRef[];
    }
  | {
      readonly kind: "fault";
      readonly error: CatalogError;
      readonly thrown: unknown;
      readonly debug: boolean;
      readonly artifacts?: readonly FileRef[];
    };

const DEBUG_FLAG = "--debug";
const APP_WARNING = "APP_WARNING";

type Running = {
  readonly cli: Cli;
  readonly report: (warning: Warning) => void;
  readonly path: string;
  readonly command: LoadedCommand;
  readonly keyGiven: boolean;
  readonly idempotencyKey: IdempotencyKey | undefined;
  readonly debug: boolean;
  readonly verbose: boolean;
};

function printed(running: Running, artifacts: readonly FileRef[]): Settled {
  return { kind: "printed", artifacts, verbose: running.verbose };
}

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
  return { kind: "fault", error, thrown, debug };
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

async function declaredFailure(running: Running, failed: Failed): Promise<Settled> {
  const misuse = misuseOf(running.command, running.cli.deps?.errors ?? [], failed);
  if (misuse !== null) {
    return fault(running, thrownOutcome(running.command.execution), new TypeError(misuse));
  }
  const { code, details, message, outcome, strategy, command } = failed;
  const suggested =
    command === undefined ? undefined : await renderSuggestion(running.cli, command);
  if (suggested?.ok === false) running.report(suggested.warning);
  const error = catalogError({
    code,
    message: message ?? defaultMessageOf(code),
    outcome,
    strategy: strategy ?? strategyOf(running, code, outcome),
    details,
    suggested: suggested?.ok === true ? suggested.command : undefined,
  });
  return { kind: "failure", error };
}

const NO_PLAN_OUTPUT = "a command with a plan needs planOutput, the schema of its plan";

function budgetOf(cli: Cli, running: Running, outcome: Outcome): Budget {
  const { command, keyGiven } = running;
  return {
    limit: cli.outputBudget ?? DEFAULT_OUTPUT_BUDGET,
    outcome,
    execution: command.execution,
    keyGiven,
  };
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
  const { command } = running;
  if (mode.kind !== "value") {
    const budget =
      mode.kind === "envelope" ? budgetOf(cli, running, succeededOutcome(command.execution)) : null;
    return { kind: "success", result: { data }, artifacts, budget };
  }
  let text: string | null;
  try {
    text = valueText(JSON.parse(JSON.stringify(data)), mode.path);
  } catch (thrown) {
    return fault(running, succeededOutcome(command.execution), thrown);
  }
  if (text !== null) host.stdout.write(`${text}\n`);
  return printed(running, artifacts);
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
  return printed(running, []);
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
  return {
    kind: "failure",
    error: writeFailed(running, named(delivered.name), delivered.cause),
    artifacts,
  };
}

function writeFailed(running: Running, target: string, cause: unknown): CatalogError {
  const outcome = succeededOutcome(running.command.execution);
  const code = errorCode(cause);
  return catalogError({
    code: "ARTIFACT_WRITE_FAILED",
    message: `Could not write ${target}${code === undefined ? "" : ` (${code})`}`,
    outcome,
    strategy: strategyOf(running, "ARTIFACT_WRITE_FAILED", outcome),
    details: null,
  });
}

const JSONL_MEDIA_TYPE = "application/x-ndjson";
const JSONL_NAME = "items.jsonl";

type Gathered =
  | { readonly ok: true; readonly meta: CollectionMeta }
  | { readonly ok: false; readonly settled: Settled };

async function gather(run: Delivered, listed: Listed, keep: Keep): Promise<Gathered> {
  const { host, running } = run;
  const { command } = running;
  const walked = await walkPages({
    ...listed,
    call: async (pageArgs) => host.runHandler(() => command.run(pageArgs)),
    keep,
  });
  if (walked.ok) return walked;
  if (walked.kind === "failed") {
    return { ok: false, settled: await declaredFailure(running, walked.failed) };
  }
  const outcome =
    walked.kind === "thrown"
      ? thrownOutcome(command.execution)
      : succeededOutcome(command.execution);
  return { ok: false, settled: fault(running, outcome, walked.thrown) };
}

async function spoolToStdout(run: Delivered, listed: Listed): Promise<Settled> {
  const { host, running } = run;
  try {
    return await withSpool(host.tmpdir, async (spool) => {
      const gathered = await gather(run, listed, async (items) => spool.append(jsonLines(items)));
      if (!gathered.ok) return gathered.settled;
      await spool.drain((chunk) => host.stdout.write(chunk));
      return printed(running, []);
    });
  } catch (thrown) {
    return fault(running, succeededOutcome(running.command.execution), thrown);
  }
}

async function list(run: Delivered, listed: Listed): Promise<Settled> {
  const { cli, host, runId, running, mode } = run;
  if (mode.kind === "stdout" && listed.listing.paging?.all === true) {
    return spoolToStdout(run, listed);
  }
  const items: unknown[] = [];
  const gathered = await gather(run, listed, async (page) => {
    items.push(...page);
  });
  if (!gathered.ok) return gathered.settled;
  const { meta } = gathered;
  if (mode.kind === "stdout") {
    host.stdout.write(jsonLines(items));
    return printed(running, []);
  }
  if (mode.kind === "file") {
    const written = await openCallerFile(mode.path, runId).write(
      JSONL_NAME,
      jsonLines(items),
      JSONL_MEDIA_TYPE,
    );
    if (!written.ok) {
      return {
        kind: "failure",
        error: writeFailed(running, `--output ${mode.path}`, written.cause),
      };
    }
    return {
      kind: "success",
      result: { data: written.ref },
      meta,
      artifacts: [],
      budget: null,
    };
  }
  const budget = budgetOf(cli, running, succeededOutcome(running.command.execution));
  return { kind: "success", result: { data: items }, meta, artifacts: [], budget };
}

async function execute(
  cli: Cli,
  host: Host,
  runId: string,
  report: (warning: Warning) => void,
): Promise<Settled> {
  const framework = host.argv[0] === SELF;
  const commands = framework ? selfCommands(cli, host) : cli.commands;
  const resolution = resolveCommand(commands, host.argv);
  if (resolution.kind === "unknown") {
    const error = catalogError({
      code: "UNKNOWN_COMMAND",
      message: resolution.message,
      outcome: "not_started",
      strategy: deriveStrategy("UNKNOWN_COMMAND", "not_started", undefined),
      details: { candidates: resolution.candidates },
    });
    return { kind: "failure", error };
  }
  const { path } = resolution;
  let command: LoadedCommand;
  let bound: Bound;
  let spec: CollectionSpec | undefined;
  try {
    command = loadedCommand(path, (await resolution.load()).default);
    spec = collectionOf(command.output);
    bound = await bindInput(
      command,
      resolution.rest,
      {
        dryRun: command.plan !== undefined,
        idempotencyKey: command.execution.idempotency === "keyed",
        output: resourceTypeOf(command.output) !== undefined || spec !== undefined,
        value: spec === undefined,
        fields: spec !== undefined,
        paging: spec?.pagination !== undefined,
      },
      host,
    );
  } catch (thrown) {
    const strategy = deriveStrategy("INTERNAL", "not_started", undefined);
    return internal(path, "not_started", strategy, thrown, debugWithoutBinding(resolution.rest));
  }
  if (!bound.ok) return { kind: "failure", error: invalidInput(path, bound.issues) };
  const { debug, verbose, dryRun, yes, idempotencyKey } = bound.framework;
  const running: Running = {
    cli,
    report,
    path,
    command,
    keyGiven: idempotencyKey !== undefined,
    idempotencyKey,
    debug,
    verbose,
  };
  if (!dryRun) {
    let needed: boolean;
    try {
      needed = needsConfirmation(command, bound.input);
    } catch (thrown) {
      return fault(running, "not_started", thrown);
    }
    if (needed && !yes) return { kind: "failure", error: confirmationRequired(path, command) };
  }
  const { listing } = bound;
  const warn = (message: string): void => {
    report({ code: APP_WARNING, message });
  };
  const { env, cwd, home, platform } = host;
  const dirs = appDirs({ cliName: cli.name, env, cwd, home, platform });
  const view: HostView = { env, cwd, dirs, warn };
  const handling: Handling = { cli, host, runId, running, dryRun, mode: bound.mode, spec, listing };
  const base = {
    input: bound.input,
    artifacts: { ref: async (file: string) => refFile(file, host.cwd) },
    warn,
    dirs,
    ...(listing === undefined ? {} : { fields: listing.fields }),
  };
  if (cli.deps === undefined || framework) return callHandlers(handling, base);
  const built = await buildDeps(cli.deps, host, view);
  if (built.kind !== "built") return buildFailure(built, running);
  try {
    return await callHandlers(handling, { ...base, deps: built.deps });
  } finally {
    const failed = await disposeDeps(built.deps, host);
    if (failed !== null) report(failed);
  }
}

const FACTORY_SUGGESTS = "only a handler may suggest a command, not the Dependencies factory";

function buildFailure(
  built: Exclude<Built, { readonly kind: "built" }>,
  running: Running,
): Settled {
  if (built.kind === "thrown") return fault(running, "not_started", built.thrown);
  const { code, details, message, strategy, command } = built.failed;
  if (command !== undefined) running.report(droppedSuggestion(command.path, FACTORY_SUGGESTS));
  const error = catalogError({
    code,
    message: message ?? defaultMessageOf(code),
    outcome: "not_started",
    strategy: strategy ?? strategyOf(running, code, "not_started"),
    details,
  });
  return { kind: "failure", error };
}

type Handling = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly running: Running;
  readonly dryRun: boolean;
  readonly mode: DeliveryMode;
  readonly spec: CollectionSpec | undefined;
  readonly listing: Listing | undefined;
};

type HandlerArgs = Parameters<LoadedCommand["run"]>[0];

async function callHandlers(handling: Handling, base: HandlerArgs): Promise<Settled> {
  const { cli, host, runId, running, dryRun, mode, spec, listing } = handling;
  const { command } = running;
  const args =
    command.execution.idempotency === "keyed"
      ? { ...base, idempotencyKey: running.idempotencyKey }
      : base;
  let runArgs: HandlerArgs = args;
  if (command.plan !== undefined) {
    let planned: unknown;
    try {
      planned = await host.runHandler(async () => command.plan?.(args));
    } catch (thrown) {
      return fault(running, "not_applied", thrown);
    }
    if (command.planOutput === undefined) {
      return fault(running, "not_applied", new TypeError(NO_PLAN_OUTPUT));
    }
    const plan = z.safeParse(command.planOutput, planned);
    if (!plan.success) return fault(running, "not_applied", plan.error);
    if (dryRun) {
      const budget = budgetOf(cli, running, "not_applied");
      return { kind: "success", result: { plan: plan.data }, artifacts: [], budget };
    }
    runArgs = { ...args, plan: plan.data };
  }
  const delivered: Delivered = { cli, host, runId, running, mode };
  if (spec !== undefined && listing !== undefined) {
    return list(delivered, { spec, listing, args: runArgs });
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
    return deliver(delivered, parsed.data);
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
  if (flag !== undefined) return { ...(await discover(flag, cli, host)), artifacts: [] };
  const startedAt = host.now();
  const runId = host.runId();
  const warnings: Warning[] = [];
  const settled = await execute(cli, host, runId, (warning) => {
    warnings.push(warning);
  });
  const meta = { runId, durationMs: host.now() - startedAt, warnings: [...warnings] };
  const artifacts = settled.artifacts ?? [];
  switch (settled.kind) {
    case "printed": {
      if (settled.verbose) {
        for (const warning of warnings) host.stderr.write(`${JSON.stringify({ warning })}\n`);
      }
      host.setExitCode(SUCCESS_EXIT_CODE);
      return { envelope: null, artifacts };
    }
    case "success": {
      const envelope: Envelope = {
        ok: true,
        ...settled.result,
        meta: { ...meta, ...settled.meta },
      };
      const line = `${JSON.stringify(envelope)}\n`;
      const { budget } = settled;
      if (budget === null || sizeOf(line) <= budget.limit) {
        writeEnvelope(envelope, host);
        return { envelope, artifacts };
      }
      const workspace = { cliName: cli.name, env: host.env, cwd: host.cwd, runId };
      const kept = await keepOversized(line, budget, workspace, artifacts);
      const failure: Envelope = { ok: false, error: kept.error, meta };
      writeEnvelope(failure, host);
      return { envelope: failure, artifacts: kept.artifacts };
    }
    case "failure": {
      const envelope: Envelope = { ok: false, error: settled.error, meta };
      writeEnvelope(envelope, host);
      return { envelope, artifacts };
    }
    case "fault": {
      const envelope: Envelope = { ok: false, error: settled.error, meta };
      if (settled.debug) host.stderr.write(`${inspect(settled.thrown)}\n`);
      writeEnvelope(envelope, host);
      return { envelope, artifacts, thrown: settled.thrown };
    }
  }
}

import { inspect } from "node:util";

import { z } from "zod";

import { type Bound, bindInput, type DeliveryMode, type Listing } from "../binding/binding.ts";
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
  type CollectionMeta,
  type DiscoveryEnvelope,
  type Envelope,
  invalidInput,
  SUCCESS_EXIT_CODE,
  writeEnvelope,
} from "../envelope/envelope.ts";
import { type Failed, isFailed } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";
import { type CollectionSpec, collectionOf, Page, projector } from "../schema/collection.ts";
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
import { withSpool } from "./lib/spool.ts";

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
      readonly meta?: CollectionMeta;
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
  return {
    ok: false,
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

type Listed = {
  readonly spec: CollectionSpec;
  readonly listing: Listing;
  readonly args: Parameters<LoadedCommand["run"]>[0];
};

type Gathered =
  | { readonly ok: true; readonly meta: CollectionMeta }
  | { readonly ok: false; readonly settled: Settled };

type Keep = (items: readonly unknown[]) => Promise<void>;

async function gather(run: Delivered, listed: Listed, keep: Keep): Promise<Gathered> {
  const { host, running } = run;
  const { command } = running;
  const { spec, listing, args } = listed;
  const { fields, paging } = listing;
  const project = projector(spec, fields);
  const broken = (thrown: unknown): Gathered => ({
    ok: false,
    settled: fault(running, succeededOutcome(command.execution), thrown),
  });
  let count = 0;
  const seen = new Set<string>(paging?.cursor === undefined ? [] : [paging.cursor]);
  let cursor = paging?.cursor;
  for (;;) {
    const pageArgs =
      paging === undefined ? args : { ...args, paging: { limit: paging.limit, cursor } };
    let returned: unknown;
    try {
      returned = await host.runHandler(() => command.run(pageArgs));
    } catch (thrown) {
      return { ok: false, settled: fault(running, thrownOutcome(command.execution), thrown) };
    }
    if (isFailed(returned)) return { ok: false, settled: declaredFailure(running, returned) };
    if (!(returned instanceof Page)) {
      return broken(new TypeError("A Collection handler must return page(items, …)"));
    }
    if (paging === undefined && returned.nextCursor !== null) {
      return broken(new TypeError("An unpaged Collection's page cannot have a nextCursor"));
    }
    if (paging !== undefined && returned.items.length > paging.limit) {
      return broken(
        new RangeError(
          `The handler returned ${String(returned.items.length)} items, over the limit of ${String(paging.limit)}`,
        ),
      );
    }
    const items: unknown[] = [];
    for (const item of returned.items) {
      const parsed = project(item);
      if (!parsed.success) return broken(parsed.error);
      items.push(parsed.data);
    }
    try {
      await keep(items);
    } catch (thrown) {
      return broken(thrown);
    }
    count += items.length;
    const { nextCursor, total } = returned;
    const meta = {
      count,
      nextCursor,
      ...(total === undefined ? {} : { total }),
      fields,
    };
    if (paging?.all !== true || nextCursor === null) return { ok: true, meta };
    if (seen.has(nextCursor)) {
      return broken(
        new Error(`--all: the handler returned the cursor '${nextCursor}' a second time`),
      );
    }
    seen.add(nextCursor);
    cursor = nextCursor;
  }
}

function jsonLines(items: readonly unknown[]): Uint8Array {
  return new TextEncoder().encode(items.map((item) => `${JSON.stringify(item)}\n`).join(""));
}

async function spoolToStdout(run: Delivered, listed: Listed): Promise<Settled> {
  const { host, running } = run;
  try {
    return await withSpool(host.tmpdir, async (spool) => {
      const gathered = await gather(run, listed, async (items) => spool.append(jsonLines(items)));
      if (!gathered.ok) return gathered.settled;
      await spool.drain((chunk) => host.stdout.write(chunk));
      return { ok: true, printed: true, artifacts: [] };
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
    return { ok: true, printed: true, artifacts: [] };
  }
  if (mode.kind === "file") {
    const written = await openCallerFile(mode.path, runId).write(
      JSONL_NAME,
      jsonLines(items),
      JSONL_MEDIA_TYPE,
    );
    if (!written.ok) {
      return { ok: false, error: writeFailed(running, `--output ${mode.path}`, written.cause) };
    }
    return {
      ok: true,
      printed: false,
      result: { data: written.ref },
      meta,
      artifacts: [],
      budget: null,
    };
  }
  const budget = {
    limit: cli.outputBudget ?? DEFAULT_OUTPUT_BUDGET,
    execution: running.command.execution,
    keyGiven: running.keyGiven,
  };
  return { ok: true, printed: false, result: { data: items }, meta, artifacts: [], budget };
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
  let spec: CollectionSpec | undefined;
  try {
    ({ default: command } = await resolution.load());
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
  const { listing } = bound;
  const base = {
    input: bound.input,
    artifacts: { ref: async (file: string) => refFile(file, host.cwd) },
    ...(listing === undefined ? {} : { fields: listing.fields }),
  };
  const args = command.execution.idempotency === "keyed" ? { ...base, idempotencyKey } : base;
  let runArgs: Parameters<LoadedCommand["run"]>[0] = args;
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
  const delivered: Delivered = { cli, host, runId, running, mode: bound.mode };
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
  if (flag !== undefined) return { ...discover(flag, cli, host), artifacts: [] };
  const startedAt = host.now();
  const runId = host.runId();
  const settled = await execute(cli, host, runId);
  const meta = { runId, durationMs: host.now() - startedAt, warnings: [] };
  const listed = settled.ok && !settled.printed ? settled.meta : undefined;
  const artifacts = settled.artifacts ?? [];
  if (settled.ok && settled.printed) {
    host.setExitCode(SUCCESS_EXIT_CODE);
    return { envelope: null, artifacts };
  }
  if (settled.ok) {
    const envelope: Envelope = { ok: true, ...settled.result, meta: { ...meta, ...listed } };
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

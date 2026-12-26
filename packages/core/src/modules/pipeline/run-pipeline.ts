import { inspect } from "node:util";

import { z } from "zod";

import {
  type Bound,
  bindInput,
  type DeliveryMode,
  type Listing,
  readArgv,
  type ReadArgv,
  timeoutIn,
} from "../binding/binding.ts";
import { beforeEndOfFlags } from "../binding/reserved.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import { SELF, selfCommands } from "../command-tree/self.ts";
import { type Cli, type LoadedCommand, loadedCommand } from "../definition/define.ts";
import type { HostView } from "../definition/deps.ts";
import { discover, findDiscoveryFlag } from "../discovery/discovery.ts";
import { defaultMessageOf, deriveStrategy } from "../envelope/catalog.ts";
import {
  catalogError,
  type DiscoveryEnvelope,
  type Envelope,
  invalidInput,
  SUCCESS_EXIT_CODE,
  type Warning,
  writeEnvelope,
} from "../envelope/envelope.ts";
import { isFailed } from "../envelope/fail.ts";
import { pendingParts } from "../envelope/pending.ts";
import type { Host } from "../host/host.ts";
import { droppedSuggestion } from "./lib/suggest.ts";
import { type CollectionSpec, collectionOf } from "../schema/collection.ts";
import { resourceTypeOf } from "../schema/resource.ts";
import { type FileRef, refFile } from "../workspace/workspace.ts";
import { appDirs } from "../workspace/dirs.ts";
import { keepOversized, sizeOf } from "./lib/budget.ts";
import { budgetOf, deliver, type Delivered, list } from "./lib/delivery.ts";
import {
  returnedFailure,
  fault,
  type Running,
  type Settled,
  type Started,
  stopped,
  strategyOf,
  voided,
  voidedByNow,
  withNext,
} from "./lib/settled.ts";
import { callApp } from "./lib/app-code.ts";
import { type Cancellation, cancellationSince } from "./lib/cancellation.ts";
import { interruptedBy, UNCAUGHT_ERROR } from "./lib/cause.ts";
import { confirmationRequired, needsConfirmation } from "./lib/confirmation.ts";
import { type Built, buildDeps, disposeDeps } from "./lib/dependencies.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

const DEBUG_FLAG = "--debug";
const APP_WARNING = "APP_WARNING";

const UNCAUGHT_ERROR_WARNING: Warning = {
  code: "UNCAUGHT_ERROR",
  message: "An error that nobody handled occurred after the result was decided",
};

const NO_PLAN_OUTPUT = "a command with a plan needs planOutput, the schema of its plan";

const PENDING_PLAN = "pending() is a result of run: a plan starts no work";

type Executed = { readonly settled: Settled; readonly debug: boolean };

async function execute(
  cli: Cli,
  host: Host,
  runId: string,
  cancellation: Cancellation,
  report: (warning: Warning) => void,
): Promise<Executed> {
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
    return { settled: { kind: "failure", error }, debug: false };
  }
  const { path } = resolution;
  cancellation.replaceTimeout(timeoutIn(resolution.rest));
  const started: Started = { path, execution: undefined, keyGiven: false, cancellation };
  let debug = debugWithoutBinding(resolution.rest);
  let command: LoadedCommand;
  let read: ReadArgv;
  let bound: Bound;
  let spec: CollectionSpec | undefined;
  try {
    command = loadedCommand(path, (await cancellation.wait(resolution.load)).default);
    spec = collectionOf(command.output);
    read = readArgv(command, resolution.rest, {
      dryRun: command.plan !== undefined,
      idempotencyKey: command.execution.idempotency === "keyed",
      output: resourceTypeOf(command.output) !== undefined || spec !== undefined,
      value: spec === undefined,
      fields: spec !== undefined,
      paging: spec?.pagination !== undefined,
    });
    ({ debug } = read.framework);
    cancellation.replaceTimeout(read.framework.timeout);
    bound = await cancellation.wait(async () => bindInput(read, host));
  } catch (thrown) {
    return { settled: fault(started, "prepare", thrown), debug };
  }
  if (!bound.ok) {
    const error = invalidInput(path, "not_started", bound.issues);
    return { settled: { kind: "failure", error }, debug };
  }
  const { verbose, dryRun, yes, idempotencyKey } = read.framework;
  const running: Running = {
    cli,
    report,
    path,
    command,
    execution: command.execution,
    keyGiven: idempotencyKey !== undefined,
    idempotencyKey,
    verbose,
    cancellation,
  };
  const { input, listing, mode } = bound;
  const handling: Handling = { cli, host, runId, running, dryRun, mode, spec, listing };
  return { settled: await runBound(handling, { framework, input, yes }), debug };
}

type BoundInput = {
  readonly framework: boolean;
  readonly input: HandlerArgs["input"];
  readonly yes: boolean;
};

async function runBound(
  handling: Handling,
  { framework, input, yes }: BoundInput,
): Promise<Settled> {
  const { cli, host, running, dryRun, listing } = handling;
  const { path, command, cancellation, report } = running;
  const stop = stopped(running, { outcome: "not_started" });
  if (stop !== null) return stop;
  if (!dryRun) {
    let needed: boolean;
    try {
      needed = needsConfirmation(command, input);
    } catch (thrown) {
      return fault(running, "prepare", thrown);
    }
    if (needed && !yes) return { kind: "failure", error: confirmationRequired(path, command) };
  }
  const warn = (message: string): void => {
    report({ code: APP_WARNING, message });
  };
  const { env, cwd, home, platform } = host;
  const { signal } = cancellation;
  const dirs = appDirs({ cliName: cli.name, env, cwd, home, platform });
  const view: HostView = { env, cwd, dirs, warn, signal };
  const base = {
    input,
    artifacts: { ref: async (file: string) => refFile(file, host.cwd) },
    warn,
    dirs,
    signal,
    ...(listing === undefined ? {} : { fields: listing.fields }),
  };
  if (cli.deps === undefined || framework) return await soundResult(handling, base);
  const built = await buildDeps(cli.deps, host, view, cancellation);
  if (built.kind !== "built") return buildFailure(built, running);
  let handlerMayStillRun = false;
  try {
    const settled = await soundResult(handling, { ...base, deps: built.deps });
    handlerMayStillRun = settled.kind === "failure" && settled.handlerMayStillRun === true;
    return settled;
  } finally {
    const failed = handlerMayStillRun ? null : await disposeDeps(built.deps, host, cancellation);
    if (failed !== null) report(failed);
  }
}

const FACTORY_SUGGESTS = "only a handler may suggest a command, not the Dependencies factory";

function buildFailure(
  built: Exclude<Built, { readonly kind: "built" }>,
  running: Running,
): Settled {
  if (built.kind === "thrown") return fault(running, "prepare", built.thrown);
  const { code, details, message, strategy, command } = built.failed;
  if (command !== undefined) running.report(droppedSuggestion(command.path, FACTORY_SUGGESTS));
  const stop = stopped(running, { outcome: "not_started", message });
  if (stop !== null) return stop;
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

async function soundResult(handling: Handling, base: HandlerArgs): Promise<Settled> {
  const { running, dryRun } = handling;
  const settled = await callHandlers(handling, base);
  const succeeded = settled.kind === "success" || settled.kind === "printed";
  return (succeeded ? voided(running, dryRun ? "plan" : "deliver") : null) ?? settled;
}

async function callHandlers(handling: Handling, base: HandlerArgs): Promise<Settled> {
  const { cli, host, runId, running, dryRun, mode, spec, listing } = handling;
  const { command } = running;
  const stop = stopped(running, { outcome: "not_started" });
  if (stop !== null) return stop;
  const args =
    command.execution.idempotency === "keyed"
      ? { ...base, idempotencyKey: running.idempotencyKey }
      : base;
  let runArgs: HandlerArgs = args;
  if (command.plan !== undefined) {
    let planned: unknown;
    try {
      planned = await callApp(host, running.cancellation, () => command.plan?.(args));
    } catch (thrown) {
      return fault(running, "plan", thrown);
    }
    if (command.planOutput === undefined) {
      return fault(running, "plan", new TypeError(NO_PLAN_OUTPUT));
    }
    if (isFailed(planned)) return returnedFailure(running, "plan", planned);
    const unsound = await voidedByNow(running, "plan", host);
    if (unsound !== null) return unsound;
    if (pendingParts(planned) !== null) {
      return fault(running, "plan", new TypeError(PENDING_PLAN));
    }
    const plan = z.safeParse(command.planOutput, planned);
    if (!plan.success) return fault(running, "plan", plan.error);
    if (dryRun) {
      const budget = budgetOf(cli, running, "plan");
      return { kind: "success", result: { plan: plan.data }, artifacts: [], budget };
    }
    const late = stopped(running, { outcome: "not_applied" });
    if (late !== null) return late;
    runArgs = { ...args, plan: plan.data };
  }
  const delivered: Delivered = { cli, host, runId, running, mode };
  if (spec !== undefined && listing !== undefined) {
    return list(delivered, { spec, listing, args: runArgs });
  }
  let returned: unknown;
  try {
    returned = await callApp(host, running.cancellation, () => command.run(runArgs));
  } catch (thrown) {
    return fault(running, "run", thrown);
  }
  if (isFailed(returned)) return returnedFailure(running, "run", returned);
  const unsound = await voidedByNow(running, "run", host);
  if (unsound !== null) return unsound;
  const unfinished = pendingParts(returned);
  const data = unfinished === null ? returned : unfinished.data;
  const parsed = z.safeParse(command.output, data);
  if (!parsed.success) return fault(running, "deliver", parsed.error);
  const settled = await deliver(delivered, parsed.data);
  return unfinished === null ? settled : withNext(running, settled, unfinished.next);
}

function debugWithoutBinding(argv: readonly string[]): boolean {
  return beforeEndOfFlags(argv).includes(DEBUG_FLAG);
}

type Answering = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly startedAt: number;
  readonly debug: boolean;
  readonly warnings: readonly Warning[];
  readonly report: (warning: Warning) => void;
};

async function printErrors(settled: Settled, host: Host): Promise<void> {
  const errors = new Set(await host.uncaught.raised());
  if (settled.kind === "fault") errors.add(settled.thrown);
  for (const error of errors) host.stderr.write(`${inspect(error)}\n`);
}

async function write(settled: Settled, answering: Answering): Promise<RunReport> {
  const { cli, host, runId, startedAt, debug, warnings, report } = answering;
  if (debug) await printErrors(settled, host);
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
      const kept = await keepOversized(line, budget, workspace, artifacts, report);
      const failure: Envelope = {
        ok: false,
        error: kept.error,
        meta: { ...meta, warnings: [...warnings] },
      };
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
      writeEnvelope(envelope, host);
      return { envelope, artifacts, thrown: settled.thrown };
    }
  }
}

function saysInternal(settled: Settled): boolean {
  return "error" in settled && settled.error.code === "INTERNAL";
}

async function settle(
  cli: Cli,
  host: Host,
  runId: string,
  created: Cancellation,
  report: (warning: Warning) => void,
): Promise<Executed & { readonly abandoned: boolean }> {
  using cancellation = created;
  const executed = await execute(cli, host, runId, cancellation, report);
  await host.uncaught.raised();
  if (cancellation.cause()?.code === "INTERNAL" && !saysInternal(executed.settled)) {
    report(UNCAUGHT_ERROR_WARNING);
  }
  return { ...executed, abandoned: cancellation.abandoned() };
}

type Answered = { readonly answer: RunReport; readonly mustEnd: boolean };

async function answered(cli: Cli, host: Host): Promise<Answered> {
  const cancellation = cancellationSince(performance.now());
  let decided: Answered | undefined;
  host.uncaught.listen(() => {
    if (decided === undefined) cancellation.cancel(UNCAUGHT_ERROR);
    else void host.end();
  });
  using untilAnswered = new DisposableStack();
  untilAnswered.use(
    host.onInterrupt((signal) => {
      cancellation.cancel(interruptedBy(signal));
    }),
  );
  const startedAt = host.now();
  const runId = host.runId();
  const warnings: Warning[] = [];
  const report = (warning: Warning): void => {
    warnings.push(warning);
  };
  const { settled, debug, abandoned } = await settle(cli, host, runId, cancellation, report);
  const answer = await write(settled, { cli, host, runId, startedAt, debug, warnings, report });
  const mishandled = (await host.uncaught.raised()).length > 0;
  decided = { answer, mustEnd: abandoned || mishandled };
  return decided;
}

/** Runs one CLI invocation on a Host, writes its Envelope and sets the exit code. Then ends the process when the framework stopped waiting for something, which would keep it alive, and for an Uncaught error, as Node would have. */
export async function runPipeline(cli: Cli, host: Host): Promise<RunReport> {
  const flag = findDiscoveryFlag(host.argv);
  if (flag !== undefined) return { ...(await discover(flag, cli, host)), artifacts: [] };
  const { answer, mustEnd } = await answered(cli, host);
  if (mustEnd) await host.end();
  return answer;
}

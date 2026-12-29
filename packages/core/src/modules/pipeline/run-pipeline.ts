import { z } from "zod";

import {
  type Bound,
  bindInput,
  type DeliveryMode,
  type Listing,
  type ProfileOffer,
  readArgv,
  type ReadArgv,
  timeoutIn,
} from "../binding/binding.ts";
import { beforeEndOfFlags } from "../binding/reserved.ts";
import { createSecrets, type Secrets } from "../binding/secrets.ts";
import { SELF } from "../command-tree/names.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import { tokenInUse } from "../definition/auth.ts";
import { type Cli, type LoadedCommand, loadedCommand } from "../definition/define.ts";
import {
  type FrameworkCommand,
  frameworkCommand,
  type ProfileUse,
  withGiven,
} from "../definition/framework-command.ts";
import type { HostView } from "../definition/deps.ts";
import { discover, findDiscoveryFlag } from "../discovery/discovery.ts";
import { defaultMessageOf, deriveStrategy } from "../envelope/catalog.ts";
import { catalogError, invalidInput, type Warning } from "../envelope/envelope.ts";
import { isFailed } from "../envelope/fail.ts";
import { pendingParts } from "../envelope/pending.ts";
import type { Host } from "../host/host.ts";
import { type Choice, chosenProfile } from "../profiles/profiles.ts";
import { droppedSuggestion } from "./lib/suggest.ts";
import { type CollectionSpec, collectionOf } from "../schema/collection.ts";
import { resourceTypeOf } from "../schema/resource.ts";
import { selfCommands } from "../self/self.ts";
import { refFile } from "../workspace/workspace.ts";
import { appDirs } from "../workspace/dirs.ts";
import { type Answering, confirmAnswer, type RunReport, writeAnswer } from "./lib/answer.ts";
import { deliver, type Delivered, list, outputBudgetOf } from "./lib/delivery.ts";
import {
  returnedFailure,
  fault,
  obstructed,
  type Running,
  type Settled,
  standingIn,
  type Started,
  stopped,
  strategyOf,
  voided,
  withNext,
  withRemedy,
} from "./lib/settled.ts";
import { callApp } from "./lib/app-code.ts";
import { type Cancellation, cancellationSince } from "./lib/cancellation.ts";
import { interruptedBy, UNCAUGHT_ERROR } from "./lib/cause.ts";
import { chooseProfile, type Configured, configure, unusableProxy } from "./lib/configuration.ts";
import { confirmationRequired, needsConfirmation } from "./lib/confirmation.ts";
import { type Built, buildDeps, disposeDeps } from "./lib/dependencies.ts";

const DEBUG_FLAG = "--debug";
const APP_WARNING = "APP_WARNING";

const UNCAUGHT_ERROR_WARNING: Warning = {
  code: "UNCAUGHT_ERROR",
  message: "An error that nobody handled occurred and did not change the result",
};

const NO_PLAN_OUTPUT = "a command with a plan needs planOutput, the schema of its plan";

const PENDING_PLAN = "pending() is a result of run: a plan starts no work";

type RunState = {
  readonly cancellation: Cancellation;
  readonly report: (warning: Warning) => void;
  readonly secrets: Secrets;
};

type Executed = {
  readonly settled: Settled;
  readonly debug: boolean;
  readonly profile: string | null;
};

async function execute(
  cli: Cli,
  host: Host,
  runId: string,
  { cancellation, report, secrets }: RunState,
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
    return { settled: { kind: "failure", error }, debug: false, profile: null };
  }
  const { path } = resolution;
  cancellation.replaceTimeout(timeoutIn(resolution.rest));
  const started: Started = { path, execution: undefined, keyGiven: false, cancellation };
  let debug = debugWithoutBinding(resolution.rest);
  let command: LoadedCommand;
  let read: ReadArgv;
  let bound: Bound;
  let spec: CollectionSpec | undefined;
  let choice: Choice = { kind: "none" };
  let own: FrameworkCommand | null;
  let unusableProxyVariable: string | null;
  try {
    unusableProxyVariable = await cancellation.wait(async () =>
      host.useProxy(secrets.noteForInspect),
    );
    const { default: exported } = await cancellation.wait(resolution.load);
    own = framework ? frameworkCommand(path, exported) : null;
    command = loadedCommand(path, exported);
    spec = collectionOf(command.output);
    const use = own === null ? null : own.profile;
    const offer = profileOffer(cli, use);
    read = readArgv(command, resolution.rest, {
      dryRun: command.plan !== undefined,
      idempotencyKey: command.execution.idempotency === "keyed",
      output: resourceTypeOf(command.output) !== undefined || spec !== undefined,
      value: spec === undefined,
      fields: spec !== undefined,
      paging: spec?.pagination !== undefined,
      profile: offer,
    });
    ({ debug } = read.framework);
    cancellation.replaceTimeout(read.framework.timeout);
    if (own !== null && own.obstacle !== null) {
      const error = obstructed(started, "prepare", own.obstacle);
      return { settled: { kind: "failure", error }, debug, profile: null };
    }
    bound = await cancellation.wait(async () => bindInput(read, host, secrets));
    if (bound.ok && offer === "taken") {
      const { profile } = read.framework;
      choice = await cancellation.wait(async () => chooseProfile(cli, host, use, profile));
    }
  } catch (thrown) {
    return { settled: fault(started, "prepare", thrown), debug, profile: null };
  }
  if (!bound.ok) {
    const error = invalidInput(path, "not_started", bound.issues);
    return { settled: { kind: "failure", error }, debug, profile: null };
  }
  const { verbose, dryRun, yes, idempotencyKey } = read.framework;
  const profile = chosenProfile(choice);
  const { outlast } = cancellation;
  const running: Running = {
    cli,
    commands,
    report,
    secrets,
    path,
    command: own === null ? command : withGiven(own, { profile: choice, report, secrets, outlast }),
    execution: command.execution,
    keyGiven: idempotencyKey !== undefined,
    idempotencyKey,
    verbose,
    cancellation,
    profile,
    tokenVariable: tokenInUse(cli, host.env),
  };
  const { input, listing, mode } = bound;
  const handling: Handling = { cli, host, runId, running, dryRun, mode, spec, listing };
  const settled = await runBound(handling, {
    use: own === null ? null : own.profile,
    input,
    yes,
    choice,
    unusableProxyVariable: own?.sendsRequests === false ? null : unusableProxyVariable,
  });
  return { settled, debug, profile };
}

function profileOffer(cli: Cli, use: ProfileUse | null): ProfileOffer {
  if (cli.settings === undefined) return "no-settings";
  return use === "argument" ? "argument" : "taken";
}

type BoundInput = {
  readonly use: ProfileUse | null;
  readonly input: HandlerArgs["input"];
  readonly yes: boolean;
  readonly choice: Choice;
  readonly unusableProxyVariable: string | null;
};

async function runBound(
  handling: Handling,
  { use, input, yes, choice, unusableProxyVariable }: BoundInput,
): Promise<Settled> {
  const { cli, host, running, dryRun, listing } = handling;
  const { path, command, cancellation, report } = running;
  const stop = stopped(running, { outcome: "not_started" });
  if (stop !== null) return stop;
  if ("problem" in choice && use !== "shown") {
    return { kind: "failure", error: obstructed(running, "prepare", choice.problem) };
  }
  if (unusableProxyVariable !== null) {
    return {
      kind: "failure",
      error: obstructed(running, "prepare", unusableProxy(unusableProxyVariable)),
    };
  }
  if (!dryRun) {
    let needed: boolean;
    try {
      needed = needsConfirmation(command, input);
    } catch (thrown) {
      return fault(running, "prepare", thrown);
    }
    if (needed && !yes) {
      return { kind: "failure", error: confirmationRequired(path, command, running.profile) };
    }
  }
  const warn = (message: string): void => {
    report({ code: APP_WARNING, message });
  };
  const { env, cwd } = host;
  const { signal } = cancellation;
  const dirs = appDirs({ ...host, cliName: cli.name });
  const base = {
    input,
    artifacts: { ref: async (file: string) => refFile(file, host.cwd) },
    warn,
    dirs,
    signal,
    ...(listing === undefined ? {} : { fields: listing.fields }),
  };
  if (use !== null) return await soundResult(handling, base);
  let configured: Configured;
  try {
    configured = await configure(running, host, choice);
  } catch (thrown) {
    return fault(running, "prepare", thrown);
  }
  if (!configured.ok) return { kind: "failure", error: configured.error };
  if (cli.deps === undefined) return await soundResult(handling, base);
  const view: HostView = { env, cwd, dirs, warn, signal, ...configured.given };
  const built = await buildDeps(cli.deps, host, view, cancellation);
  if (built.kind !== "built") return await buildFailure(built, running);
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

async function buildFailure(
  built: Exclude<Built, { readonly kind: "built" }>,
  running: Running,
): Promise<Settled> {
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
  return { kind: "failure", error: await withRemedy(running, error) };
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
    const unsound = voided(running, "plan");
    if (unsound !== null) return unsound;
    if (pendingParts(planned) !== null) {
      return fault(running, "plan", new TypeError(PENDING_PLAN));
    }
    const plan = z.safeParse(command.planOutput, planned);
    if (!plan.success) return fault(running, "plan", plan.error);
    if (dryRun) {
      const standing = standingIn(running, "plan");
      const limit = outputBudgetOf(cli);
      return { kind: "success", result: { plan: plan.data }, artifacts: [], standing, limit };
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
  const unsound = voided(running, "run");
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

async function settle(
  cli: Cli,
  host: Host,
  runId: string,
  created: Cancellation,
  { report, secrets }: Omit<RunState, "cancellation">,
): Promise<Executed & { readonly abandoned: boolean }> {
  using cancellation = created;
  const executed = await execute(cli, host, runId, { cancellation, report, secrets });
  await host.uncaught.raised();
  const { settled } = executed;
  const decidedBy = "cause" in settled ? settled.cause : undefined;
  if (cancellation.cause() === UNCAUGHT_ERROR && decidedBy !== UNCAUGHT_ERROR) {
    report(UNCAUGHT_ERROR_WARNING);
  }
  return { ...executed, abandoned: cancellation.abandoned() };
}

type Answered = { readonly answer: RunReport; readonly mustEnd: boolean };

type Written = { readonly confirmed: Promise<RunReport>; readonly mustEnd: boolean };

async function written(cli: Cli, host: Host, cancellation: Cancellation): Promise<Written> {
  using untilWritten = new DisposableStack();
  untilWritten.use(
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
  const secrets = createSecrets();
  const { settled, debug, profile, abandoned } = await settle(cli, host, runId, cancellation, {
    report,
    secrets,
  });
  const answering: Answering = {
    cli,
    host,
    runId,
    startedAt,
    debug,
    profile,
    warnings,
    report,
    secrets,
  };
  try {
    const answer = await writeAnswer(settled, answering);
    return { confirmed: confirmAnswer(answer, settled, answering), mustEnd: abandoned };
  } finally {
    await cancellation.outlasted();
  }
}

async function answered(cli: Cli, host: Host): Promise<Answered> {
  const cancellation = cancellationSince(performance.now());
  let decided: Answered | undefined;
  host.uncaught.listen(() => {
    if (decided === undefined) cancellation.cancel(UNCAUGHT_ERROR);
    else void host.end();
  });
  const { confirmed, mustEnd } = await written(cli, host, cancellation);
  const answer = await confirmed;
  const mishandled = (await host.uncaught.raised()).length > 0;
  decided = { answer, mustEnd: mustEnd || mishandled };
  return decided;
}

/** Runs one CLI invocation on a Host, writes its Envelope and sets the exit code. Then ends the process when the framework stopped waiting for something, which would keep it alive, and for an Uncaught error, as Node would have. Nothing here ends the process before the work that has to outlast the Run is over, and no Interrupt cuts that off. */
export async function runPipeline(cli: Cli, host: Host): Promise<RunReport> {
  const flag = findDiscoveryFlag(host.argv);
  if (flag !== undefined) return { ...(await discover(flag, cli, host)), artifacts: [] };
  const { answer, mustEnd } = await answered(cli, host);
  if (mustEnd) await host.end();
  return answer;
}

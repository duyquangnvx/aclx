import type { Cli, LoadedCommand } from "../../definition/define.ts";
import { type IdempotencyKey, judgedIssues } from "../../binding/binding.ts";
import type { Secrets } from "../../binding/secrets.ts";
import type { Commands } from "../../command-tree/tree.ts";
import {
  type CatalogError,
  type DeclaredEffect,
  defaultMessageOf,
  deriveStrategy,
  type ErrorCode,
  type Outcome,
  type RecoveryStrategy,
  type Standing,
  type SuggestedCommand,
  unexpectedErrorIn,
} from "../../envelope/catalog.ts";
import {
  catalogError,
  type CollectionMeta,
  invalidInput,
  suggesting,
  type Warning,
} from "../../envelope/envelope.ts";
import type { AnyInvalidInput, Failed, JudgedFlag, ReturnedFailure } from "../../envelope/fail.ts";
import { type Obstacle, obstacleIn } from "../../envelope/obstacle.ts";
import type { Suggestion } from "../../envelope/suggestion.ts";
import type { FileRef } from "../../workspace/workspace.ts";
import { Abandoned, type Cancellation } from "./cancellation.ts";
import type { Cause } from "./cause.ts";
import { type FailingStage, misuseOf } from "./misuse.ts";
import { outcomeOf, type Stage } from "./stage.ts";
import { renderSuggestion } from "./suggest.ts";

/** What a Run comes to. A success carries its `standing` for the failure that takes its place when it exceeds `limit`, the Output budget, or stdout does not take it; a failure names the `cause` of the Cancellation when that decided it. */
export type Settled =
  | {
      readonly kind: "success";
      readonly result:
        | { readonly data: unknown; readonly next?: SuggestedCommand }
        | { readonly plan: unknown };
      readonly meta?: CollectionMeta;
      readonly artifacts: readonly FileRef[];
      readonly standing: Standing;
      readonly limit: number | null;
    }
  | {
      readonly kind: "printed";
      readonly text: string | null;
      readonly standing: Standing;
      readonly artifacts: readonly FileRef[];
      readonly verbose: boolean;
    }
  | {
      readonly kind: "failure";
      readonly error: CatalogError;
      readonly cause?: Cause;
      readonly artifacts?: readonly FileRef[];
      readonly handlerMayStillRun?: true;
    }
  | {
      readonly kind: "fault";
      readonly error: CatalogError;
      readonly cause?: Cause;
      readonly thrown: unknown;
      readonly artifacts?: readonly FileRef[];
    };

/** A Run whose command was found; `execution` is undefined until the command is loaded. */
export type Started = {
  readonly path: string;
  readonly execution: DeclaredEffect | undefined;
  readonly keyGiven: boolean;
  readonly cancellation: Cancellation;
};

/** `commands` is the tree that holds the command: the app's or the framework's own. `tokenVariable` is the variable that signs the Run in, or null when its Profile does. */
export type Running = Started & {
  readonly cli: Cli;
  readonly commands: Commands;
  readonly report: (warning: Warning) => void;
  readonly secrets: Secrets;
  readonly command: LoadedCommand;
  readonly idempotencyKey: IdempotencyKey | undefined;
  readonly verbose: boolean;
  readonly profile: string | null;
  readonly tokenVariable: string | null;
};

export function standingIn(running: Running, stage: Stage): Standing {
  const { execution, keyGiven } = running;
  return { outcome: outcomeOf(stage, execution), execution, keyGiven };
}

function internal(started: Started, outcome: Outcome, thrown: unknown): Settled {
  const { path } = started;
  const error = catalogError({
    code: "INTERNAL",
    message: unexpectedErrorIn(path),
    outcome,
    strategy: strategyOf(started, "INTERNAL", outcome),
    details: null,
  });
  return { kind: "fault", error, thrown };
}

export function strategyOf(started: Started, code: ErrorCode, outcome: Outcome): RecoveryStrategy {
  return deriveStrategy(code, outcome, started.execution, started.keyGiven);
}

type Advised = Pick<Failed, "code" | "strategy"> & { readonly outcome: Outcome };

function strategyWith(started: Started, { code, outcome, strategy }: Advised): RecoveryStrategy {
  const derived = strategyOf(started, code, outcome);
  if (strategy === undefined) return derived;
  const dropsTheKey = derived === "retry_same_key" && strategy === "manual";
  return dropsTheKey ? derived : strategy;
}

/** The error of a Run that ends in this stage because the framework cannot give it what it needs. */
export function obstructed(started: Started, stage: Stage, obstacle: Obstacle): CatalogError {
  const outcome = outcomeOf(stage, started.execution);
  const { command, ...parts } = obstacle;
  const own = "strategy" in obstacle ? obstacle.strategy : undefined;
  const strategy = strategyWith(started, { code: obstacle.code, outcome, strategy: own });
  const error = catalogError({ ...parts, outcome, strategy });
  return command === undefined || strategy !== "manual" ? error : suggesting(error, command);
}

type Known = {
  readonly outcome: Outcome;
  readonly message?: string | undefined;
};

export type Stopped = Extract<Settled, { readonly kind: "failure" }> & { readonly cause: Cause };

/** Settles a cancelled Run with what is known about it, or returns null while the Run may go on. */
export function stopped(started: Started, { outcome, message }: Known): Stopped | null {
  const cause = started.cancellation.cause();
  if (cause === null) return null;
  const { code, details } = cause;
  const sentence = cause.message(started.path);
  const error = catalogError({
    code,
    message: message === undefined ? sentence : `${sentence}. ${message}`,
    outcome,
    strategy: strategyOf(started, code, outcome),
    details,
  });
  return { kind: "failure", error, cause };
}

/** Settles a cancelled Run with the outcome of its stage. After an Uncaught error nothing vouches for what `run` returned, so the outcome stays that of `run`. */
export function stoppedIn(started: Started, stage: Stage): Stopped | null {
  const doubtful = stage === "deliver" && started.cancellation.cause()?.code === "INTERNAL";
  return stopped(started, { outcome: outcomeOf(doubtful ? "run" : stage, started.execution) });
}

export function voided(started: Started, stage: Stage): Stopped | null {
  return started.cancellation.cause()?.voidsSuccess === true ? stoppedIn(started, stage) : null;
}

/** Settles a Run whose stage ended without a result: it threw, or the framework stopped waiting for it. An Obstacle that the app let through keeps its own Error code. */
export function fault(started: Started, stage: Stage, thrown: unknown): Settled {
  const stop = stoppedIn(started, stage);
  if (stop !== null) {
    if (thrown instanceof Abandoned) return { ...stop, handlerMayStillRun: true };
    return { kind: "fault", error: stop.error, cause: stop.cause, thrown };
  }
  const obstacle = obstacleIn(thrown);
  if (obstacle !== null)
    return { kind: "fault", error: obstructed(started, stage, obstacle), thrown };
  return internal(started, outcomeOf(stage, started.execution), thrown);
}

function misused(running: Running, stage: FailingStage, misuse: string): Settled {
  return fault(running, stage, new TypeError(misuse));
}

function inputRefused(
  running: Running,
  stage: FailingStage,
  failed: AnyInvalidInput,
  flags: readonly JudgedFlag[],
): Settled {
  const judged = judgedIssues(running.command, failed.issues, flags, running.secrets);
  if (judged.ok) {
    const message = judged.issues.map((issue) => issue.message).join("; ");
    return (
      stopped(running, { outcome: "not_applied", message }) ?? {
        kind: "failure",
        error: invalidInput(running.path, "not_applied", judged.issues),
      }
    );
  }
  const misuse = `fail('INVALID_INPUT') expected a path into the command's input, or a flag whose value the caller gave to this call, got ${judged.misplaced}`;
  return misused(running, stage, misuse);
}

async function rendered(
  running: Running,
  suggestion: Suggestion,
): Promise<SuggestedCommand | undefined> {
  const suggested = await renderSuggestion(running, suggestion);
  if (suggested.ok) return suggested.command;
  running.report(suggested.warning);
  return undefined;
}

/** Adds the command that asks about unfinished work to a success that is written as an Envelope. */
export async function withNext(
  running: Running,
  settled: Settled,
  suggestion: Suggestion,
): Promise<Settled> {
  if (settled.kind !== "success" || !("data" in settled.result)) return settled;
  const next = await rendered(running, suggestion);
  return next === undefined ? settled : { ...settled, result: { ...settled.result, next } };
}

/** Tells the caller of an `AUTH_REQUIRED` that the app returned how to get another token: with a command where the failure takes one, and in the message otherwise. */
export async function withRemedy(
  { cli: { name, auth }, profile, tokenVariable: variable }: Running,
  error: CatalogError,
): Promise<CatalogError> {
  if (error.code !== "AUTH_REQUIRED" || auth === undefined) return error;
  const { remedyFor } = await import("../../auth/remedy.ts");
  const { strategy, command: suggested } = error.recovery;
  const takesCommand = strategy === "manual" && suggested === undefined;
  const { advice, command } = remedyFor({ name, auth }, { profile, variable, takesCommand });
  const advised = advice === null ? error : { ...error, message: sentences(error.message, advice) };
  return command === null ? advised : suggesting(advised, command);
}

function sentences(first: string, second: string): string {
  return `${first}${/[.!?]$/v.test(first) ? "" : "."} ${second}`;
}

/** Settles a failure `plan` or `run` returned; `flags` are the Framework flags whose value the caller gave to that call. */
export async function returnedFailure(
  running: Running,
  stage: FailingStage,
  failed: ReturnedFailure,
  flags: readonly JudgedFlag[] = [],
): Promise<Settled> {
  if (failed.code === "INVALID_INPUT") return inputRefused(running, stage, failed, flags);
  const misuse = misuseOf(running.command, running.cli.deps?.errors ?? [], stage, failed);
  if (misuse !== null) return misused(running, stage, misuse);
  const { code, details, message, outcome, command } = failed;
  const decided = stopped(running, { outcome, message }) ?? {
    kind: "failure",
    error: catalogError({
      code,
      message: message ?? defaultMessageOf(code),
      outcome,
      strategy: strategyWith(running, failed),
      details,
    }),
  };
  const isTheSameCall = decided.error.recovery.strategy === "retry_same_key";
  const suggested =
    command === undefined || isTheSameCall ? undefined : await rendered(running, command);
  const error = suggested === undefined ? decided.error : suggesting(decided.error, suggested);
  return { ...decided, error: await withRemedy(running, error) };
}

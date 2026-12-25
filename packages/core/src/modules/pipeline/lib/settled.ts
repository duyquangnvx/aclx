import type { Cli, LoadedCommand } from "../../definition/define.ts";
import { type IdempotencyKey, judgedIssues } from "../../binding/binding.ts";
import {
  type CatalogError,
  type DeclaredEffect,
  defaultMessageOf,
  deriveStrategy,
  type ErrorCode,
  type Outcome,
  type RecoveryStrategy,
  type SuggestedCommand,
} from "../../envelope/catalog.ts";
import {
  catalogError,
  type CollectionMeta,
  invalidInput,
  type Warning,
} from "../../envelope/envelope.ts";
import type { AnyInvalidInput, JudgedFlag, ReturnedFailure } from "../../envelope/fail.ts";
import type { Suggestion } from "../../envelope/suggestion.ts";
import type { FileRef } from "../../workspace/workspace.ts";
import type { Budget } from "./budget.ts";
import type { Cancellation } from "./cancellation.ts";
import { type FailingStage, misuseOf } from "./misuse.ts";
import { renderSuggestion } from "./suggest.ts";

export type Settled =
  | {
      readonly kind: "success";
      readonly result:
        | { readonly data: unknown; readonly next?: SuggestedCommand }
        | { readonly plan: unknown };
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

export type Running = {
  readonly cli: Cli;
  readonly report: (warning: Warning) => void;
  readonly path: string;
  readonly command: LoadedCommand;
  readonly keyGiven: boolean;
  readonly idempotencyKey: IdempotencyKey | undefined;
  readonly debug: boolean;
  readonly verbose: boolean;
  readonly outcomes: Outcomes;
  readonly cancellation: Cancellation;
};

type Outcomes = { readonly succeeded: Outcome; readonly thrown: Outcome };

export function outcomesOf(execution: DeclaredEffect): Outcomes {
  return execution.effect === "read"
    ? { succeeded: "not_applied", thrown: "not_applied" }
    : { succeeded: "applied", thrown: "unknown" };
}

export function printed(running: Running, artifacts: readonly FileRef[]): Settled {
  return { kind: "printed", artifacts, verbose: running.verbose };
}

export function internal(
  { path, debug }: Pick<Running, "path" | "debug">,
  outcome: Outcome,
  strategy: RecoveryStrategy,
  thrown: unknown,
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

export function strategyOf(running: Running, code: ErrorCode, outcome: Outcome): RecoveryStrategy {
  return deriveStrategy(code, outcome, running.command.execution, running.keyGiven);
}

type Known = {
  readonly outcome: Outcome;
  readonly message?: string | undefined;
  readonly suggested?: SuggestedCommand | undefined;
};

type Stopped = Extract<Settled, { readonly kind: "failure" }>;

/** Settles a cancelled Run with what is known about it, or returns null while the Run may go on. */
export function stopped(running: Running, { outcome, message, suggested }: Known): Stopped | null {
  const cause = running.cancellation.cause();
  if (cause === null) return null;
  const { code, details } = cause;
  const error = catalogError({
    code,
    message: message === undefined ? cause.message : `${cause.message}. ${message}`,
    outcome,
    strategy: strategyOf(running, code, outcome),
    details,
    suggested,
  });
  return { kind: "failure", error };
}

export function fault(running: Running, outcome: Outcome, thrown: unknown): Settled {
  const stop = stopped(running, { outcome });
  if (stop !== null) return { kind: "fault", error: stop.error, thrown, debug: running.debug };
  const strategy = strategyOf(running, "INTERNAL", outcome);
  return internal(running, outcome, strategy, thrown);
}

function misused(running: Running, stage: FailingStage, misuse: string): Settled {
  const worst = stage === "plan" ? "not_applied" : running.outcomes.thrown;
  return fault(running, worst, new TypeError(misuse));
}

function inputRefused(
  running: Running,
  stage: FailingStage,
  failed: AnyInvalidInput,
  flags: readonly JudgedFlag[],
): Settled {
  const judged = judgedIssues(running.command, failed.issues, flags);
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
  const suggested = await renderSuggestion(running.cli, suggestion);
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
  const { code, details, message, outcome, strategy, command } = failed;
  const suggested = command === undefined ? undefined : await rendered(running, command);
  const stop = stopped(running, { outcome, message, suggested });
  if (stop !== null) return stop;
  const error = catalogError({
    code,
    message: message ?? defaultMessageOf(code),
    outcome,
    strategy: strategy ?? strategyOf(running, code, outcome),
    details,
    suggested,
  });
  return { kind: "failure", error };
}

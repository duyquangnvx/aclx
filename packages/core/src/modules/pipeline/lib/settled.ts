import type { Cli, LoadedCommand } from "../../definition/define.ts";
import type { IdempotencyKey } from "../../binding/binding.ts";
import type { Secrets } from "../../secrets/secrets.ts";
import type { Commands } from "../../command-tree/tree.ts";
import {
  type CatalogError,
  catalogError,
  type DeclaredEffect,
  defaultMessageOf,
  type Outcome,
  type Standing,
  type SuggestedCommand,
  suggesting,
  unexpectedErrorIn,
} from "../../envelope/catalog.ts";
import type { CollectionMeta, Warning } from "../../envelope/envelope.ts";
import type { Failed } from "../../envelope/fail.ts";
import { type Obstacle, obstacleIn } from "../../envelope/obstacle.ts";
import { withoutAsyncParse } from "../../schema/async-parse.ts";
import type { FileRef } from "../../workspace/workspace.ts";
import { Abandoned, type Cancellation } from "./cancellation.ts";
import type { Cause } from "./cause.ts";
import { outcomeOf, type Stage } from "./stage.ts";

/** What a Run comes to. A success, printed or not, carries its `started` and `stage` for the failure that takes its place when it exceeds `limit`, the Output budget, JSON cannot carry it or stdout does not take it; a failure names the `cause` of the Cancellation when that decided it. */
export type Settled =
  | {
      readonly kind: "success";
      readonly result:
        | { readonly data: unknown; readonly next?: SuggestedCommand }
        | { readonly plan: unknown };
      readonly meta?: CollectionMeta;
      readonly artifacts: readonly FileRef[];
      readonly started: Started;
      readonly stage: Stage;
      readonly limit: number | null;
    }
  | {
      readonly kind: "printed";
      readonly text: string | null;
      readonly started: Started;
      readonly stage: Stage;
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

function standingWith({ execution, keyGiven }: Started, outcome: Outcome): Standing {
  return { outcome, execution, keyGiven };
}

export function standingIn(started: Started, stage: Stage): Standing {
  return standingWith(started, outcomeOf(stage, started.execution));
}

function internal(started: Started, stage: Stage, thrown: unknown): Settled {
  const error = catalogError(standingIn(started, stage), {
    code: "INTERNAL",
    message: unexpectedErrorIn(started.path),
    details: null,
  });
  return { kind: "fault", error, thrown };
}

/** The error of a Run that ends in this stage because the framework cannot give it what it needs. */
export function obstructed(started: Started, stage: Stage, obstacle: Obstacle): CatalogError {
  return catalogError(standingIn(started, stage), obstacle);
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
  const error = catalogError(standingWith(started, outcome), {
    code,
    message: message === undefined ? sentence : `${sentence}. ${message}`,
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
export function fault(started: Started, stage: Stage, caught: unknown): Settled {
  const thrown = withoutAsyncParse(caught);
  const stop = stoppedIn(started, stage);
  if (stop !== null) {
    if (thrown instanceof Abandoned) return { ...stop, handlerMayStillRun: true };
    return { kind: "fault", error: stop.error, cause: stop.cause, thrown };
  }
  const obstacle = obstacleIn(thrown);
  if (obstacle !== null)
    return { kind: "fault", error: obstructed(started, stage, obstacle), thrown };
  return internal(started, stage, thrown);
}

/** Does the work of a stage, and settles the Run when that throws. */
export async function inStage(
  started: Started,
  stage: Stage,
  work: () => Promise<Settled>,
): Promise<Settled> {
  try {
    return await work();
  } catch (thrown) {
    return fault(started, stage, thrown);
  }
}

type Failure = Extract<Settled, { readonly kind: "failure" }>;

/** Settles a Run with the failure that code of the app returned, under the code of the cause when the Run is cancelled. */
export function failedWith(
  started: Started,
  outcome: Outcome,
  { code, details, message, strategy }: Failed,
): Failure {
  const stop = stopped(started, { outcome, message });
  if (stop !== null) return stop;
  const error = catalogError(standingWith(started, outcome), {
    code,
    message: message ?? defaultMessageOf(code),
    details,
    strategy,
  });
  return { kind: "failure", error };
}

/** Tells the caller of an `AUTH_REQUIRED` how to get another token: with a command where the failure takes one, and in the message otherwise. */
export async function withRemedy(
  { cli: { name, auth }, profile, tokenVariable: variable }: Running,
  settled: Settled,
): Promise<Settled> {
  if (auth === undefined || !("error" in settled)) return settled;
  if (settled.error.code !== "AUTH_REQUIRED") return settled;
  const { remedied } = await import("../../auth/remedy.ts");
  const { message: problem, recovery } = settled.error;
  const takesCommand = recovery.strategy === "manual" && recovery.command === undefined;
  const unsigned = { problem, profile, variable, takesCommand };
  const { message, command } = remedied({ name, auth }, unsigned);
  const error = { ...settled.error, message };
  return { ...settled, error: command === null ? error : suggesting(error, command) };
}

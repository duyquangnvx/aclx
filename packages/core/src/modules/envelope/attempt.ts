import { fail, type Failed, type HandlerOutcome } from "./fail.ts";
import type { Obstacle } from "./obstacle.ts";

type FailedAttempt<P> = { readonly ok: false; readonly problem: P };

/** What some work gave, or the problem that kept it from being done. */
export type Attempt<T, P = Unusable> = { readonly ok: true; readonly value: T } | FailedAttempt<P>;

/** Why the framework cannot go on until a person has done something, such as correct a file, unset a variable or choose another server. */
export type Unusable = Extract<Obstacle, { readonly code: "USER_ACTION_REQUIRED" }>;

export function failed<P>(problem: P): FailedAttempt<P> {
  return { ok: false, problem };
}

export function needsPerson(message: string): Unusable {
  return { code: "USER_ACTION_REQUIRED", message, details: null };
}

/** Why a handler of the framework cannot give its answer. */
export type Problem = Extract<
  Obstacle,
  { readonly code: "NOT_FOUND" | "USER_ACTION_REQUIRED" | "UNAVAILABLE" }
>;

/** The failure of a handler that cannot go on for this reason. */
export function failedBy<P extends Problem, O extends HandlerOutcome = "not_applied">(
  problem: P,
  outcome?: O,
): Failed<P["code"], O, "manual" | undefined, undefined>;
export function failedBy(problem: Problem, outcome: HandlerOutcome = "not_applied"): Failed {
  const { message } = problem;
  if (problem.code !== "UNAVAILABLE") return fail(problem.code, { message, outcome });
  const { details, strategy } = problem;
  return fail(problem.code, { message, outcome, strategy, ...details });
}

import type { Refusal } from "./refusal.ts";

type FailedAttempt<P> = { readonly ok: false; readonly problem: P };

/** What some work gave, or the problem that kept it from being done. */
export type Attempt<T, P = Unusable> = { readonly ok: true; readonly value: T } | FailedAttempt<P>;

/** Why the framework cannot go on until a person has done something, such as correct a file, unset a variable or choose another server. */
export type Unusable = Extract<Refusal, { readonly code: "USER_ACTION_REQUIRED" }>;

export function failed<P>(problem: P): FailedAttempt<P> {
  return { ok: false, problem };
}

export function needsPerson(message: string): Unusable {
  return { code: "USER_ACTION_REQUIRED", message, details: null };
}

import type { Suggestion } from "./suggestion.ts";

const PENDING: unique symbol = Symbol("aclx.pending");

/** A success whose work goes on elsewhere after the Run; build it with `pending`. */
export interface Pending<T> {
  readonly [PENDING]: { readonly data: T; readonly next: Suggestion };
}

/**
 * Returns the result of a command whose work is not finished when the Run ends, such as a job a service has only
 * accepted, with the `next(path, input)` that asks about that work. Its Envelope holds the rendered command under
 * `next`; a suggestion the framework cannot render is dropped with a `NEXT_FAILED` warning.
 */
export function pending<const T>(data: T, next: Suggestion): Pending<T> {
  return { [PENDING]: { data, next } };
}

/** The data and the suggestion of a `pending` result, or `null` for any other value. */
export function pendingParts(value: unknown): Pending<unknown>[typeof PENDING] | null {
  return isPending(value) ? value[PENDING] : null;
}

function isPending(value: unknown): value is Pending<unknown> {
  return typeof value === "object" && value !== null && PENDING in value;
}

import type { Details } from "../envelope/catalog.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import type { Suggestion } from "../envelope/suggestion.ts";

/** The Error codes that `httpFail` returns, for the `errors` of every command that sends a request. */
export const HTTP_ERRORS = [
  "AUTH_REQUIRED",
  "USER_ACTION_REQUIRED",
  "UNAVAILABLE",
  "RATE_LIMITED",
] as const;

type RefusalStatus =
  | 400
  | 402
  | 403
  | 404
  | 405
  | 406
  | 409
  | 410
  | 411
  | 412
  | 413
  | 414
  | 415
  | 416
  | 417
  | 421
  | 422
  | 423
  | 424
  | 425
  | 426
  | 428
  | 431
  | 451;

/** A Refusal as a request lists it: by the name that the service gives it, or by its status, which is any registered client error but 401, 407, 408 and 429, since those mean the same for every request. */
export type Refusal = RefusalStatus | (string & {});

/** What a failed request may have changed. */
export type RequestOutcome = "not_applied" | "unknown";

export type RefusedAs<R extends Refusal> = R extends unknown
  ? { readonly reason: "refused"; readonly refusal: R; readonly outcome: "not_applied" }
  : never;

/** Why a request has no result, other than a Refusal. */
export type Unanswered =
  | ({
      readonly reason: "unavailable";
      readonly refusal?: number | string;
    } & Details<"UNAVAILABLE">)
  | { readonly reason: "misconfigured"; readonly cause: "network" | "upstream" }
  | ({ readonly reason: "rate-limited" } & Details<"RATE_LIMITED">)
  | { readonly reason: "unauthorized" }
  | { readonly reason: "needs-person" };

/** Why a request has no result, and in `outcome` what that says about the change it asked for: `O` is `"unknown"` for a `write`. `R` holds the Refusals that the request lists; `httpFail` reports every other failure. A Refusal says that nothing was changed. One that answers a `write` after a try that may have been carried out does not, so it is the `refusal` of an `unavailable` failure, whether the request lists it or not. */
export type HttpFailure<R extends Refusal = never, O extends RequestOutcome = "not_applied"> = (
  | RefusedAs<R>
  | (Unanswered & { readonly outcome: O | "not_applied" })
) & {
  readonly ok: false;
  readonly message: string;
};

export type HttpResult<T, R extends Refusal = never, O extends RequestOutcome = "not_applied"> =
  | { readonly ok: true; readonly value: T }
  | HttpFailure<R, O>;

type Text = string | undefined;

type OutcomeAfter<O extends RequestOutcome, P extends Text, A extends Text> = P extends string
  ? "partial"
  : A extends string
    ? "applied"
    : O | "not_applied";

type HttpFailed<
  O extends RequestOutcome,
  G extends Suggestion | undefined,
  P extends Text,
  A extends Text,
> = Failed<
  (typeof HTTP_ERRORS)[number],
  OutcomeAfter<O, P, A>,
  "manual" | undefined,
  G | undefined
>;

type HttpFailOptions<G extends Suggestion | undefined, P extends Text, A extends Text> = {
  readonly command?: G;
} & (
  | { readonly message?: Text; readonly partial?: undefined; readonly applied?: undefined }
  | { readonly partial: P; readonly applied?: undefined; readonly message?: undefined }
  | { readonly applied: A; readonly partial?: undefined; readonly message?: undefined }
);

/** Turns a failed request into the `fail()` of the command that sent it, except for a Refusal that the request lists, which the command has to report. A command that changed something before this request says in `applied` that its whole change was made, or in `partial` which part, and `command` is the `next(path, input)` that checks the change. */
export function httpFail<
  O extends RequestOutcome = "not_applied",
  const G extends Suggestion | undefined = undefined,
  const P extends Text = undefined,
  const A extends Text = undefined,
>(failure: HttpFailure<never, O>, options: HttpFailOptions<G, P, A> = {}): HttpFailed<O, G, P, A> {
  const { partial, applied } = options;
  const changed = partial ?? applied;
  const afterAChange = partial === undefined ? "applied" : "partial";
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript does not decide a conditional type of a type parameter: `P` or `A` is a text exactly when its option is.
  const outcome = (changed === undefined ? failure.outcome : afterAChange) as OutcomeAfter<O, P, A>;
  const message =
    changed === undefined ? (options.message ?? failure.message) : `${changed} ${failure.message}`;
  const command = outcome === "not_applied" ? undefined : options.command;
  const told = { message, outcome, command };
  switch (failure.reason) {
    case "unavailable":
      return fail("UNAVAILABLE", { ...told, cause: failure.cause });
    case "misconfigured":
      return fail("UNAVAILABLE", { ...told, cause: failure.cause, strategy: "manual" });
    case "rate-limited":
      return fail("RATE_LIMITED", { ...told, retryAfterMs: failure.retryAfterMs });
    case "unauthorized":
      return fail("AUTH_REQUIRED", told);
    case "needs-person":
      return fail("USER_ACTION_REQUIRED", told);
  }
}

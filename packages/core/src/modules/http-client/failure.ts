import type { Details } from "../envelope/catalog.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import type { Suggestion } from "../envelope/suggestion.ts";

/** The Error codes that `httpFail` returns, for the `errors` of every command that sends a request. */
export const HTTP_ERRORS = ["AUTH_REQUIRED", "UNAVAILABLE", "RATE_LIMITED"] as const;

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

type RefusedAs<R extends Refusal> = R extends unknown
  ? { readonly reason: "refused"; readonly refusal: R }
  : never;

/** What went wrong with a request, whatever it was to do. */
export type Reason<R extends Refusal = never> =
  | ({ readonly reason: "unavailable" } & Details<"UNAVAILABLE">)
  | { readonly reason: "misconfigured"; readonly cause: "network" | "upstream" }
  | ({ readonly reason: "rate-limited" } & Details<"RATE_LIMITED">)
  | { readonly reason: "unauthorized" }
  | RefusedAs<R>;

/** Why a request has no result, and in `outcome` what that says about the change it asked for: `O` is `"unknown"` for a `write`. `R` holds the Refusals that the request lists; `httpFail` reports every other failure. */
export type HttpFailure<
  R extends Refusal = never,
  O extends RequestOutcome = "not_applied",
> = Reason<R> & {
  readonly ok: false;
  readonly outcome: O | "not_applied";
  readonly message: string;
};

export type HttpResult<T, R extends Refusal = never, O extends RequestOutcome = "not_applied"> =
  | { readonly ok: true; readonly value: T }
  | HttpFailure<R, O>;

type OutcomeAfter<O extends RequestOutcome, P extends string | undefined> = P extends string
  ? "partial"
  : O | "not_applied";

type HttpFailed<
  O extends RequestOutcome,
  G extends Suggestion | undefined,
  P extends string | undefined,
> = Failed<(typeof HTTP_ERRORS)[number], OutcomeAfter<O, P>, "manual" | undefined, G | undefined>;

type HttpFailOptions<G extends Suggestion | undefined, P extends string | undefined> = {
  readonly command?: G;
} & (
  | { readonly message?: string | undefined; readonly partial?: undefined }
  | { readonly partial: P; readonly message?: undefined }
);

/** Turns a failed request into the `fail()` of the command that sent it. A Refusal that the request lists is left to the command. `message` takes the place of the one of the failure. `partial` is for a command that changed something before this request: it says what, comes before the message of the failure and makes the outcome `partial`. `command` is the `next(path, input)` that checks the change, so it is left out when nothing changed. */
export function httpFail<
  O extends RequestOutcome = "not_applied",
  const G extends Suggestion | undefined = undefined,
  const P extends string | undefined = undefined,
>(failure: HttpFailure<never, O>, options: HttpFailOptions<G, P> = {}): HttpFailed<O, G, P> {
  const { partial } = options;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript does not decide a conditional type of a type parameter: `P` is a text exactly when `partial` is.
  const outcome = (partial === undefined ? failure.outcome : "partial") as OutcomeAfter<O, P>;
  const message =
    partial === undefined ? (options.message ?? failure.message) : `${partial} ${failure.message}`;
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
  }
}

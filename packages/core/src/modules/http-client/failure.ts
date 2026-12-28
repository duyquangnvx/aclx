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

type HttpFailed<O extends RequestOutcome, G extends Suggestion | undefined> = Failed<
  (typeof HTTP_ERRORS)[number],
  O | "not_applied",
  "manual" | undefined,
  G | undefined
>;

/** Turns a failed request into the `fail()` of the command that sent it. A Refusal that the request lists is left to the command. `message` takes the place of the one of the failure, and `command` is the `next(path, input)` that checks an uncertain change, so it is left out when nothing changed. */
export function httpFail<
  O extends RequestOutcome = "not_applied",
  const G extends Suggestion | undefined = undefined,
>(
  failure: HttpFailure<never, O>,
  options: { readonly message?: string | undefined; readonly command?: G } = {},
): HttpFailed<O, G> {
  const { outcome } = failure;
  const { message = failure.message } = options;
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

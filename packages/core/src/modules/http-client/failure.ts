import type { Details } from "../envelope/catalog.ts";
import { fail, type Failed } from "../envelope/fail.ts";

/** The Error codes that `httpFail` returns, for the `errors` of every command that sends a request. */
export const HTTP_ERRORS = ["AUTH_REQUIRED", "UNAVAILABLE", "RATE_LIMITED"] as const;

type RefusalStatus =
  | 400
  | 402
  | 403
  | 404
  | 405
  | 406
  | 407
  | 408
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

/** A Refusal as a request lists it: by the name that the service gives it, or by its status, which is any registered client error but 401 and 429, since those mean the same for every request. */
export type Refusal = RefusalStatus | (string & {});

type Failing = {
  readonly ok: false;
  readonly outcome: "not_applied";
  readonly message: string;
};

export type Refused<R extends Refusal> = R extends unknown
  ? Failing & { readonly reason: "refused"; readonly refusal: R }
  : never;

/** Why a request has no result. `R` holds the Refusals that the request lists; `httpFail` reports every other failure. */
export type HttpFailure<R extends Refusal = never> =
  | (Failing & { readonly reason: "unavailable" } & Details<"UNAVAILABLE">)
  | (Failing & { readonly reason: "misconfigured"; readonly cause: "network" | "upstream" })
  | (Failing & { readonly reason: "rate-limited" } & Details<"RATE_LIMITED">)
  | (Failing & { readonly reason: "unauthorized" })
  | Refused<R>;

export type HttpResult<T, R extends Refusal = never> =
  | { readonly ok: true; readonly value: T }
  | HttpFailure<R>;

type HttpFailed = Failed<
  (typeof HTTP_ERRORS)[number],
  "not_applied",
  "manual" | undefined,
  undefined
>;

/** Turns a failed request into the `fail()` of the command that sent it. A Refusal that the request lists is left to the command. */
export function httpFail(failure: HttpFailure): HttpFailed {
  const { message } = failure;
  switch (failure.reason) {
    case "unavailable":
      return fail("UNAVAILABLE", { message, cause: failure.cause });
    case "misconfigured":
      return fail("UNAVAILABLE", { message, cause: failure.cause, strategy: "manual" });
    case "rate-limited":
      return fail("RATE_LIMITED", { message, retryAfterMs: failure.retryAfterMs });
    case "unauthorized":
      return fail("AUTH_REQUIRED", { message });
  }
}

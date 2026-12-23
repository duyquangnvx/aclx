import { fail, type Failed, type Suggestion } from "@aclx/core";

import { TOKEN_VARIABLE } from "../environment.ts";
import type { Failure } from "../modules/service-client/service-client.ts";

/** The Error codes that every command calling the Podcast service declares; the Dependencies factory declares the rest. */
export const SERVICE_ERRORS = ["UNAVAILABLE", "RATE_LIMITED"] as const;

type Outcome = Failure["outcome"];

type ServiceCode = (typeof SERVICE_ERRORS)[number] | "AUTH_REQUIRED";

type RefusalStatus = 403 | 404 | 410;

type RefusalCode = "NOT_FOUND" | "PERMISSION_DENIED";

type Reported<C extends ServiceCode | RefusalCode, O extends Outcome> = Failed<
  C,
  O | "not_applied",
  undefined
>;

type Options = {
  readonly check?: Suggestion;
};

/**
 * Reports a failed request as the Expected failure of the command that sent it. A refusal with another status means
 * something else to each command, which handles it first. `check` is the command that shows whether the change was
 * made, suggested when that is unknown. A reply that could not be read is thrown, since only the
 * framework reports `INTERNAL`.
 */
export function serviceFailure<O extends Outcome>(
  failure: Failure<O>,
  options?: Options,
): Reported<ServiceCode, O>;
export function serviceFailure<O extends Outcome>(
  failure: Failure<O, RefusalStatus>,
  options?: Options,
): Reported<ServiceCode | RefusalCode, O>;
export function serviceFailure(
  failure: Failure<Outcome, RefusalStatus>,
  { check }: Options = {},
): Reported<ServiceCode | RefusalCode, Outcome> {
  switch (failure.reason) {
    case "unavailable": {
      const { cause, message, outcome } = failure;
      const command = outcome === "unknown" ? check : undefined;
      return fail("UNAVAILABLE", { cause, message, outcome, command });
    }
    case "rate-limited":
      return fail("RATE_LIMITED", {
        retryAfterMs: failure.retryAfterMs,
        message: "The Podcast service is limiting requests and did not carry this one out",
      });
    case "unauthorized":
      return fail("AUTH_REQUIRED", {
        message: `The Podcast service does not accept the token in ${TOKEN_VARIABLE}. Ask the user for a valid one`,
      });
    case "refused":
      return fail(failure.status === 403 ? "PERMISSION_DENIED" : "NOT_FOUND", {
        message: failure.message,
      });
    case "unreadable":
      throw failure.error;
  }
}

import { fail, type Failed, type Suggestion } from "@aclx/core";

import { TOKEN_VARIABLE } from "../environment.ts";
import type { Failure } from "../modules/service-client/service-client.ts";

/** The Error codes that every command calling the Podcast service declares; the Dependencies factory declares the rest. */
export const SERVICE_ERRORS = ["UNAVAILABLE", "RATE_LIMITED"] as const;

type Outcome = Failure["outcome"];

type ServiceCode = (typeof SERVICE_ERRORS)[number] | "AUTH_REQUIRED";

type RefusalStatus = 403 | 404 | 410;

type RefusalCode = "NOT_FOUND" | "PERMISSION_DENIED";

type Reported<C extends ServiceCode | RefusalCode, O extends Outcome | "partial"> = Failed<
  C,
  O | "not_applied",
  undefined
>;

type Options<P extends "partial"> = {
  readonly check?: Suggestion;
  readonly note?: string;
  readonly outcome?: P | undefined;
};

/**
 * Reports a failed request as the Expected failure of the command that sent it, and suggests `check`, the command that
 * shows whether the change was made, when that is unknown. `note` follows the reason in the message, and `outcome`
 * replaces the request's own when the Run made another change before it. A command reports a refusal with any other
 * status itself, and a reply that could not be read is thrown, since only the framework reports `INTERNAL`.
 */
export function serviceFailure<O extends Outcome, P extends "partial" = never>(
  failure: Failure<O>,
  options?: Options<P>,
): Reported<ServiceCode, O | NoInfer<P>>;
export function serviceFailure<O extends Outcome, P extends "partial" = never>(
  failure: Failure<O, RefusalStatus>,
  options?: Options<P>,
): Reported<ServiceCode | RefusalCode, O | NoInfer<P>>;
export function serviceFailure(
  failure: Failure<Outcome, RefusalStatus>,
  { check, note, ...options }: Options<"partial"> = {},
): Reported<ServiceCode | RefusalCode, Outcome | "partial"> {
  const outcome = options.outcome ?? failure.outcome;
  const explained = (reason: string): string =>
    note === undefined ? reason : `${reason.replace(/\.$/u, "")}. ${note}`;
  switch (failure.reason) {
    case "unavailable": {
      const message = explained(failure.message);
      const command = failure.outcome === "unknown" ? check : undefined;
      return fail("UNAVAILABLE", { cause: failure.cause, message, outcome, command });
    }
    case "rate-limited":
      return fail("RATE_LIMITED", {
        retryAfterMs: failure.retryAfterMs,
        message: explained(
          "The Podcast service is limiting requests and did not carry this one out",
        ),
        outcome,
      });
    case "unauthorized":
      return fail("AUTH_REQUIRED", {
        message: explained(
          `The Podcast service does not accept the token in ${TOKEN_VARIABLE}. Ask the user for a valid one`,
        ),
        outcome,
      });
    case "refused":
      return fail(failure.status === 403 ? "PERMISSION_DENIED" : "NOT_FOUND", {
        message: explained(failure.message),
        outcome,
      });
    case "unreadable":
      throw failure.error;
  }
}

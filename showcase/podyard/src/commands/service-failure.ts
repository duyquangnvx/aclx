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
  O,
  undefined
>;

type Options = {
  readonly check?: Suggestion;
};

/**
 * Reports a failed request as the Expected failure of the command that sent it: `check` is the command to suggest when
 * something may have changed, and `progress`, in full sentences, what the command had changed before, which makes the
 * outcome `partial`. A command reports a refusal with any other status itself, and a reply that could not be read is
 * thrown, since only the framework reports `INTERNAL`.
 */
export function serviceFailure(
  failure: Failure<Outcome, RefusalStatus>,
  options: Options & { readonly progress: string },
): Reported<ServiceCode | RefusalCode, "partial">;
export function serviceFailure<O extends Outcome>(
  failure: Failure<O>,
  options?: Options,
): Reported<ServiceCode, O | "not_applied">;
export function serviceFailure<O extends Outcome>(
  failure: Failure<O, RefusalStatus>,
  options?: Options,
): Reported<ServiceCode | RefusalCode, O | "not_applied">;
export function serviceFailure(
  failure: Failure<Outcome, RefusalStatus>,
  { check, progress }: Options & { readonly progress?: string } = {},
): Reported<ServiceCode | RefusalCode, Outcome | "partial"> {
  if (failure.reason === "unreadable") throw failure.error;
  const outcome: Outcome | "partial" = progress === undefined ? failure.outcome : "partial";
  const command = outcome === "not_applied" ? undefined : check;
  const told = (message: string) => ({
    message: progress === undefined ? message : `${progress} ${message}`,
    outcome,
    command,
  });
  switch (failure.reason) {
    case "unavailable":
      return fail("UNAVAILABLE", { ...told(failure.message), cause: failure.cause });
    case "rate-limited":
      return fail("RATE_LIMITED", {
        ...told("The Podcast service is limiting requests and did not carry this one out"),
        retryAfterMs: failure.retryAfterMs,
      });
    case "unauthorized":
      return fail(
        "AUTH_REQUIRED",
        told(
          `The Podcast service does not accept the token in ${TOKEN_VARIABLE}. Ask the user for a valid one`,
        ),
      );
    case "refused":
      return fail(
        failure.status === 403 ? "PERMISSION_DENIED" : "NOT_FOUND",
        told(failure.message),
      );
  }
}

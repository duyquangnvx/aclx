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

type Progress<P extends "partial"> = {
  readonly message: string;
  readonly outcome?: P | undefined;
};

type Options<P extends "partial"> = {
  readonly check?: Suggestion | undefined;
  readonly progress?: Progress<P>;
};

/**
 * Reports a failed request as the Expected failure of the command that sent it: `check` is the command to suggest when
 * something may have changed, and `progress` says, in full sentences, how far the Run came, with the outcome `partial`
 * when it had changed something before. A command reports a refusal with any other status itself, and a reply that could
 * not be read is thrown, since only the framework reports `INTERNAL`.
 */
export function serviceFailure<O extends Outcome, P extends "partial" = never>(
  failure: Failure<O>,
  options?: Options<P>,
): Reported<ServiceCode, O | "not_applied" | NoInfer<P>>;
export function serviceFailure<O extends Outcome, P extends "partial" = never>(
  failure: Failure<O, RefusalStatus>,
  options?: Options<P>,
): Reported<ServiceCode | RefusalCode, O | "not_applied" | NoInfer<P>>;
export function serviceFailure(
  failure: Failure<Outcome, RefusalStatus>,
  { check, progress }: Options<"partial"> = {},
): Reported<ServiceCode | RefusalCode, Outcome | "partial"> {
  if (failure.reason === "unreadable") throw failure.error;
  const outcome = progress?.outcome ?? failure.outcome;
  const command = outcome === "not_applied" ? undefined : check;
  const told = (message: string) => ({
    message: progress === undefined ? message : `${progress.message} ${message}`,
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

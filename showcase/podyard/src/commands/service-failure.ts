import { fail, type Suggestion } from "@aclx/core";

import { TOKEN_VARIABLE } from "../environment.ts";
import type { Failure } from "../modules/service-client/service-client.ts";

/** The Error codes that every command calling the Podcast service declares; the Dependencies factory declares the rest. */
export const SERVICE_ERRORS = ["UNAVAILABLE", "RATE_LIMITED"] as const;

type Outcome = Failure["outcome"];

type CommonRefusal = 403 | 404 | 410;

type Progress<P extends "partial"> = {
  readonly message: string;
  readonly outcome?: P | undefined;
};

type Options<P extends "partial"> = {
  readonly check?: Suggestion | undefined;
  readonly progress?: Progress<P>;
};

function told<O extends Outcome, P extends "partial">(
  message: string,
  applied: O,
  { check, progress }: Options<P>,
) {
  const outcome = progress?.outcome ?? applied;
  return {
    message: progress === undefined ? message : `${progress.message} ${message}`,
    outcome,
    command: outcome === "not_applied" ? undefined : check,
  };
}

/**
 * Reports a failed request as the Expected failure of the command that sent it: `check` is the command to suggest when
 * something may have changed, and `progress` says how far the Run came, `partial` when it had changed something before.
 * A reply that could not be read is thrown, and a refusal is left to the command or to `resourceFailure`.
 */
export function serviceFailure<O extends Outcome, P extends "partial" = never>(
  failure: Failure<O>,
  options: Options<P> = {},
) {
  switch (failure.reason) {
    case "unreadable":
      throw failure.error;
    case "unavailable":
      return fail("UNAVAILABLE", {
        ...told(failure.message, failure.outcome, options),
        cause: failure.cause,
      });
    case "misconfigured": {
      const { message, outcome, command } = told(failure.message, failure.outcome, options);
      return outcome === "not_applied"
        ? fail("UNAVAILABLE", { message, cause: "network", strategy: "manual" })
        : fail("UNAVAILABLE", { message, cause: "network", outcome, command });
    }
    case "rate-limited":
      return fail("RATE_LIMITED", {
        ...told(
          "The Podcast service is limiting requests and did not carry this one out",
          failure.outcome,
          options,
        ),
        retryAfterMs: failure.retryAfterMs,
      });
    case "unauthorized":
      return fail(
        "AUTH_REQUIRED",
        told(
          `The Podcast service does not accept the token in ${TOKEN_VARIABLE}. Ask the user for a valid one`,
          failure.outcome,
          options,
        ),
      );
  }
}

/** What to do when a lookup after `failure` does not find what the request was to create; `again` is the repeat. */
export function ifNotThere(failure: Failure, again: string): string {
  const mayStillArrive = failure.reason === "unavailable" && failure.cause === "timeout";
  const wait = "wait and look again, since a slow request can still arrive, before you ";
  return `If it is not there, ${mayStillArrive ? wait : ""}${again}.`;
}

/** Reports what `serviceFailure` does, and the refusal of a Show or an Episode that is missing, deleted or someone else's. */
export function resourceFailure<O extends Outcome, P extends "partial" = never>(
  failure: Failure<O, CommonRefusal>,
  options: Options<P> = {},
) {
  if (failure.reason !== "refused") return serviceFailure(failure, options);
  const { refusal, message, outcome } = failure;
  return fail(refusal === 403 ? "PERMISSION_DENIED" : "NOT_FOUND", told(message, outcome, options));
}

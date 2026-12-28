import { fail, type Suggestion } from "@aclx/core";
import { type HttpFailure, httpFail, type RequestOutcome } from "@aclx/core/http";

type CommonRefusal = 403 | 404 | 410;

function codeOf(refusal: CommonRefusal) {
  return refusal === 403 ? "PERMISSION_DENIED" : "NOT_FOUND";
}

/** Reports why a request for a Show or an Episode failed, one that is missing, deleted or someone else's included. */
export function resourceFailure<O extends RequestOutcome = "not_applied">(
  failure: HttpFailure<CommonRefusal, O>,
) {
  if (failure.reason !== "refused") return httpFail(failure);
  const { refusal, message, outcome } = failure;
  return fail(codeOf(refusal), { message, outcome });
}

/** Reports what `resourceFailure` does for a command that has already changed something: `partial` says what. */
export function resourceFailureAfter(
  partial: string,
  failure: HttpFailure<CommonRefusal, "unknown">,
  command?: Suggestion,
) {
  if (failure.reason !== "refused") return httpFail(failure, { partial, command });
  const message = `${partial} ${failure.message}`;
  return fail(codeOf(failure.refusal), { message, outcome: "partial", command });
}

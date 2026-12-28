import { fail } from "@aclx/core";
import { type HttpFailure, httpFail } from "@aclx/core/http";

/** Reports why a request for a Show or an Episode failed, one that is missing, deleted or someone else's included. */
export function lookupFailure<O extends "not_applied" | "unknown" = "not_applied">(
  failure: HttpFailure<403 | 404 | 410, O>,
) {
  if (failure.reason !== "refused") return httpFail(failure);
  const { refusal, message, outcome } = failure;
  return fail(refusal === 403 ? "PERMISSION_DENIED" : "NOT_FOUND", { message, outcome });
}

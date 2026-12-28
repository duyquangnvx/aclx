import { fail } from "@aclx/core";
import { type HttpFailure, httpFail } from "@aclx/core/http";

/** Reports why a Show or an Episode could not be read, one that is missing, deleted or someone else's included. */
export function lookupFailure(failure: HttpFailure<403 | 404 | 410>) {
  if (failure.reason !== "refused") return httpFail(failure);
  const { refusal, message } = failure;
  return fail(refusal === 403 ? "PERMISSION_DENIED" : "NOT_FOUND", { message });
}

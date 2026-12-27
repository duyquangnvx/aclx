import { fail } from "@aclx/core";

import type { Refusal } from "./service.js";

/** The codes of `failure`, which every command that asks the service lists in its `errors`. */
export const SERVICE_ERRORS = [
  "AUTH_REQUIRED",
  "NOT_FOUND",
  "PERMISSION_DENIED",
  "RATE_LIMITED",
  "UNAVAILABLE",
] as const;

const FORBIDDEN = 403;
const NOT_FOUND = 404;

/** Reports a refusal of a request that changes nothing. */
export function failure(refusal: Refusal) {
  switch (refusal.reason) {
    case "no-token":
      return fail("AUTH_REQUIRED", { message: "The podcast service does not accept the token" });
    case "refused":
      switch (refusal.status) {
        case FORBIDDEN:
          return fail("PERMISSION_DENIED", { message: refusal.detail });
        case NOT_FOUND:
          return fail("NOT_FOUND", { message: refusal.detail });
        default:
          throw new Error(`The podcast service refused with ${refusal.status}: ${refusal.detail}`);
      }
    case "too-many-requests":
      return fail("RATE_LIMITED", { retryAfterMs: refusal.retryAfterMs });
    case "unavailable":
      return fail("UNAVAILABLE", {
        cause: "upstream",
        message: "The podcast service cannot answer now",
      });
    case "no-reply":
      return fail("UNAVAILABLE", {
        cause: refusal.cause,
        message: "The podcast service did not reply",
      });
  }
}

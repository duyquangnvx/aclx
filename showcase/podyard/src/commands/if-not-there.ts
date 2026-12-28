import type { HttpFailure } from "@aclx/core/http";

/** What to do when a lookup after `failure` does not find what the request was to create; `again` is the repeat. */
export function ifNotThere(failure: HttpFailure<never, "unknown">, again: string): string {
  const mayStillArrive = failure.reason === "unavailable" && failure.cause === "timeout";
  const wait = "wait and look again, since a slow request can still arrive, before you ";
  return `If it is not there, ${mayStillArrive ? wait : ""}${again}.`;
}

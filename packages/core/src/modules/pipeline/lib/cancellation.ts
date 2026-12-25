import type { Timeout } from "../../binding/binding.ts";
import type { Details } from "../../envelope/catalog.ts";

type Cause = {
  readonly code: "DEADLINE_EXCEEDED";
  readonly message: string;
  readonly details: Details<"DEADLINE_EXCEEDED">;
};

/** The request that a Run stop. `cause` says why, as the failure reports it, or is null while the Run may go on. Disposing it lets the process end before the Deadline. */
export interface Cancellation extends Disposable {
  readonly signal: AbortSignal;
  cause(): Cause | null;
}

/** Watches the Deadline of a Run that started at `startedAt` on the monotonic clock of `performance`. */
export function watchDeadline(startedAt: number, timeout: Timeout | undefined): Cancellation {
  const controller = new AbortController();
  const { signal } = controller;
  if (timeout === undefined) return { signal, cause: () => null, [Symbol.dispose]: () => {} };
  const deadline = startedAt + timeout.ms;
  const passed: Cause = {
    code: "DEADLINE_EXCEEDED",
    message: `The limit of --timeout ${timeout.text} ran out`,
    details: { timeoutMs: timeout.ms },
  };
  const left = Math.max(0, deadline - performance.now());
  const timer = setTimeout(() => {
    controller.abort();
  }, left);
  return {
    signal,
    cause: () => {
      const heldBackByBlockedLoop = !signal.aborted && performance.now() >= deadline;
      if (heldBackByBlockedLoop) controller.abort();
      return signal.aborted ? passed : null;
    },
    [Symbol.dispose]: () => {
      clearTimeout(timer);
    },
  };
}

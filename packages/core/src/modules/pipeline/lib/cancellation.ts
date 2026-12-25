import type { Timeout } from "../../binding/binding.ts";
import type { Details } from "../../envelope/catalog.ts";
import type { Interrupt } from "../../host/host.ts";

const GRACE_PERIOD_MS = 500;

const OVER: unique symbol = Symbol("the Grace period is over");

type CauseWith<C extends "DEADLINE_EXCEEDED" | "CANCELLED"> = {
  readonly code: C;
  readonly message: string;
  readonly details: Details<C>;
};

type Cause = CauseWith<"DEADLINE_EXCEEDED"> | CauseWith<"CANCELLED">;

/** What `wait` rejects with once the Grace period is over: the framework stopped waiting, and the work may still go on. */
export class Abandoned extends Error {}

/**
 * The request that a Run stop, and the one Grace period that follows it. `limit` sets the Timeout in place of an
 * earlier one, and changes nothing after the Cancellation. `interrupt` reports an Interrupt; the first cause counts,
 * and a Deadline that has passed by then came first. `cause` says why the Run was asked to stop, as the failure
 * reports it, or is null while the Run may go on. `wait` calls `work` and waits for it: as long as it takes while the
 * Run may go on, and until the Grace period is over after the Cancellation; then it rejects with `Abandoned`.
 * `over` is aborted right after that, so that work the framework no longer waits for changes nothing the caller sees.
 * `abandoned` says whether that happened, so that something the framework no longer waits for may keep the process
 * alive. Disposing it lets the process end before the Deadline, and nothing cancels the Run after that.
 */
export interface Cancellation extends Disposable {
  readonly signal: AbortSignal;
  readonly over: AbortSignal;
  limit(timeout: Timeout | undefined): void;
  readonly interrupt: (by: Interrupt) => void;
  cause(): Cause | null;
  wait<T>(work: () => Promise<T> | T): Promise<T>;
  abandoned(): boolean;
}

/** The Cancellation of a Run that started at `startedAt` on the monotonic clock of `performance`. `beforeAbort` is called once, right before `signal` is aborted. */
export function cancellationSince(startedAt: number, beforeAbort: () => void): Cancellation {
  const controller = new AbortController();
  const over = new AbortController();
  const gracePeriodEnd = Promise.withResolvers<typeof OVER>();
  let cause: Cause | null = null;
  let deadline: { readonly at: number; readonly passed: Cause } | undefined;
  let deadlineTimer: NodeJS.Timeout | undefined;
  let gracePeriodTimer: NodeJS.Timeout | undefined;
  let abandoned = false;
  let disposed = false;
  const cancel = (by: Cause): void => {
    if (cause !== null || disposed) return;
    cause = by;
    gracePeriodTimer = setTimeout(() => {
      gracePeriodEnd.resolve(OVER);
      over.abort();
    }, GRACE_PERIOD_MS);
    beforeAbort();
    controller.abort();
  };
  const noticeDeadline = (): void => {
    const due = deadline;
    const heldBackByBlockedLoop = due !== undefined && performance.now() >= due.at;
    if (heldBackByBlockedLoop) cancel(due.passed);
  };
  return {
    signal: controller.signal,
    over: over.signal,
    limit: (timeout) => {
      clearTimeout(deadlineTimer);
      deadline = undefined;
      if (timeout === undefined || cause !== null) return;
      const at = startedAt + timeout.ms;
      const passed: Cause = {
        code: "DEADLINE_EXCEEDED",
        message: `The limit of --timeout ${timeout.text} ran out`,
        details: { timeoutMs: timeout.ms },
      };
      deadline = { at, passed };
      const left = Math.max(0, at - performance.now());
      deadlineTimer = setTimeout(() => {
        cancel(passed);
      }, left);
    },
    interrupt: (by) => {
      noticeDeadline();
      cancel({
        code: "CANCELLED",
        message: `${by} interrupted the Run`,
        details: { signal: by },
      });
    },
    cause: () => {
      noticeDeadline();
      return cause;
    },
    wait: async (work) => {
      const first = await Promise.race([(async () => work())(), gracePeriodEnd.promise]);
      if (first !== OVER) return first;
      abandoned = true;
      throw new Abandoned("The Grace period is over");
    },
    abandoned: () => abandoned,
    [Symbol.dispose]: () => {
      disposed = true;
      clearTimeout(deadlineTimer);
      clearTimeout(gracePeriodTimer);
    },
  };
}

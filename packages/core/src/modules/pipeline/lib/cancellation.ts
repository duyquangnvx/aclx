import type { Timeout } from "../../binding/binding.ts";
import type { Outlast } from "../../definition/framework-command.ts";
import { type Cause, deadlinePassed } from "./cause.ts";

const GRACE_PERIOD_MS = 500;

const OVER: unique symbol = Symbol("the Grace period is over");

/** What `wait` rejects with once the Grace period is over: the framework stopped waiting, and the work may still go on. */
export class Abandoned extends Error {}

/** The request that a Run stop, for the first cause that occurs, and the one Grace period that every `wait` shares after it: when that is over, `wait` rejects with `Abandoned` and `over` is aborted, so that what is no longer waited for changes nothing the caller sees. `outlast` does work that must not be cut off once it has started, such as storing a token that a server gives only once: the process ends only when `outlasted` resolves, so such work has to end by itself. None starts once the Run is cancelled, or once `outlasted` has resolved. Disposing the Cancellation lets the process end before the Deadline, and nothing cancels the Run after that. */
export interface Cancellation extends Disposable {
  readonly signal: AbortSignal;
  readonly over: AbortSignal;
  replaceTimeout(timeout: Timeout | undefined): void;
  cancel(cause: Cause): void;
  cause(): Cause | null;
  wait<T>(work: () => Promise<T> | T): Promise<T>;
  abandoned(): boolean;
  readonly outlast: Outlast;
  outlasted(): Promise<void>;
}

/** The Cancellation of a Run that started at `startedAt` on the monotonic clock of `performance`. */
export function cancellationSince(startedAt: number): Cancellation {
  const controller = new AbortController();
  const over = new AbortController();
  const gracePeriodEnd = Promise.withResolvers<typeof OVER>();
  let cause: Cause | null = null;
  let deadline: { readonly at: number; readonly passed: Cause } | undefined;
  let deadlineTimer: NodeJS.Timeout | undefined;
  let gracePeriodTimer: NodeJS.Timeout | undefined;
  const outlasting = new Set<Promise<unknown>>();
  let isOver = false;
  let abandoned = false;
  let disposed = false;
  const cancelFor = (by: Cause): void => {
    if (cause !== null || disposed) return;
    cause = by;
    gracePeriodTimer = setTimeout(() => {
      gracePeriodEnd.resolve(OVER);
      over.abort();
    }, GRACE_PERIOD_MS);
    controller.abort();
  };
  const noticeDeadline = (): void => {
    const due = deadline;
    const heldBackByBlockedLoop = due !== undefined && performance.now() >= due.at;
    if (heldBackByBlockedLoop) cancelFor(due.passed);
  };
  return {
    signal: controller.signal,
    over: over.signal,
    replaceTimeout: (timeout) => {
      clearTimeout(deadlineTimer);
      deadline = undefined;
      if (timeout === undefined || cause !== null) return;
      const at = startedAt + timeout.ms;
      const passed = deadlinePassed(timeout);
      deadline = { at, passed };
      const left = Math.max(0, at - performance.now());
      deadlineTimer = setTimeout(() => {
        cancelFor(passed);
      }, left);
    },
    cancel: (by) => {
      noticeDeadline();
      cancelFor(by);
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
    outlast: async (work) => {
      if (cause !== null || isOver) throw new DOMException("The Run is over", "AbortError");
      const started = work();
      outlasting.add(started);
      try {
        return await started;
      } finally {
        outlasting.delete(started);
      }
    },
    outlasted: async () => {
      while (outlasting.size > 0) await Promise.allSettled(outlasting);
      isOver = true;
    },
    [Symbol.dispose]: () => {
      disposed = true;
      clearTimeout(deadlineTimer);
      clearTimeout(gracePeriodTimer);
    },
  };
}

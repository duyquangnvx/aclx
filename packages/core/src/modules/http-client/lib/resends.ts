import { pause } from "../../auth/clock.ts";
import type { Refusal } from "../failure.ts";
import type { NoResult, Verdict } from "./meaning.ts";

const USUAL_WAITS_MS = [250, 1000] as const;
const VARIATION = 0.2;
const LONGEST_WAITING_MS = 5000;

/** The tries of one request that got no result, in order. The Run was stopped before the next one when `isStopped`. */
export type Failed<R extends Refusal> = {
  readonly ok: false;
  readonly earlier: readonly NoResult<R>[];
  readonly last: NoResult<R>;
  readonly isStopped: boolean;
};

type Answered<T, R extends Refusal> = { readonly ok: true; readonly value: T } | Failed<R>;

type Rules = {
  readonly isIdempotent: boolean;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
};

function isSafeAndMayHelp(
  { reason, mayHaveChanged }: NoResult<Refusal>,
  isIdempotent: boolean,
): boolean {
  if (mayHaveChanged && !isIdempotent) return false;
  return (
    reason.reason === "rate-limited" ||
    (reason.reason === "unavailable" && reason.cause !== "timeout")
  );
}

function varied(ms: number): number {
  return ms * (1 - VARIATION + 2 * VARIATION * Math.random());
}

/** Sends a request with `sendOnce`, and again while that cannot make a change twice, may help and fits into `timeoutMs`, which `sendOnce` gets the rest of. Why it follows these rules is in `docs/adr/0023`. */
export async function withResends<T, R extends Refusal>(
  sendOnce: (msLeft: number) => Promise<Verdict<T, R>>,
  { isIdempotent, timeoutMs, signal }: Rules,
): Promise<Answered<T, R>> {
  const endsAt = performance.now() + timeoutMs;
  const msLeft = (): number => Math.ceil(endsAt - performance.now());
  const earlier: NoResult<R>[] = [];
  let waitedMs = 0;
  for (;;) {
    const last = await sendOnce(msLeft());
    if (last.ok) return last;
    const failed = { ok: false, earlier, last, isStopped: false } as const;
    const usualWaitMs = USUAL_WAITS_MS[earlier.length];
    if (usualWaitMs === undefined || !isSafeAndMayHelp(last, isIdempotent)) return failed;
    const waitMs = last.retryAfterMs ?? varied(usualWaitMs);
    waitedMs += waitMs;
    if (waitedMs > LONGEST_WAITING_MS || waitMs >= msLeft()) return failed;
    await pause(waitMs, signal);
    if (signal.aborted) return { ...failed, isStopped: true };
    if (msLeft() <= 0) return failed;
    earlier.push(last);
  }
}

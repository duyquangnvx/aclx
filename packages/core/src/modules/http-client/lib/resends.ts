import { pause } from "../../host/pause.ts";
import type { Refusal, Unanswered } from "../failure.ts";
import type { NoResult, Verdict } from "./meaning.ts";

const USUAL_WAITS_MS = [250, 1000] as const;
const VARIATION = 0.2;
const LONGEST_WAITING_MS = 5000;

type Doubtful = {
  readonly reason: Extract<Unanswered, { readonly reason: "unavailable" }>;
  readonly what: string;
};

/** What the tries of one request came to without a result. `doubtful` is the latest try before the `last` that may have been carried out, and the Run was stopped before the next one when `isStopped`. */
export type Failed<R extends Refusal> = {
  readonly ok: false;
  readonly tries: number;
  readonly doubtful: Doubtful | undefined;
  readonly last: NoResult<R>;
  readonly isStopped: boolean;
};

type Answered<T, R extends Refusal> = { readonly ok: true; readonly value: T } | Failed<R>;

type Rules = {
  readonly isIdempotent: boolean;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
};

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
  let doubtful: Doubtful | undefined;
  let waitedMs = 0;
  for (let tries = 1; ; tries += 1) {
    const startedAt = performance.now();
    const last = await sendOnce(msLeft());
    const tookMs = performance.now() - startedAt;
    if (last.ok) return last;
    const failed = { ok: false, tries, doubtful, last, isStopped: false } as const;
    const usualWaitMs = USUAL_WAITS_MS[tries - 1];
    if (usualWaitMs === undefined || last.refusal !== undefined) return failed;
    const { reason, what, mayHaveChanged } = last;
    if (mayHaveChanged) {
      if (!isIdempotent || reason.reason !== "unavailable") return failed;
      doubtful = { reason, what };
    }
    const mayPass =
      reason.reason === "rate-limited" ||
      (reason.reason === "unavailable" && reason.cause !== "timeout");
    if (!mayPass) return failed;
    const waitMs = last.retryAfterMs ?? varied(usualWaitMs);
    waitedMs += waitMs;
    if (waitedMs > LONGEST_WAITING_MS || msLeft() - waitMs <= tookMs) return failed;
    await pause(waitMs, signal);
    if (signal.aborted) return { ...failed, isStopped: true };
    if (msLeft() <= tookMs) return failed;
  }
}

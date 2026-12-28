import type { GiveToken } from "../../definition/auth.ts";
import { pause } from "../../host/pause.ts";
import type { Refusal, Unanswered } from "../failure.ts";
import { tokenFrom } from "./bearer.ts";
import type { NoAnswer, NoResult, Verdict } from "./meaning.ts";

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
  readonly giveToken: GiveToken | undefined;
  readonly isIdempotent: boolean;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
};

function varied(ms: number): number {
  return ms * (1 - VARIATION + 2 * VARIATION * Math.random());
}

function tooLate({ what }: NoAnswer, timeoutMs: number): NoAnswer {
  return {
    ok: false,
    reason: { reason: "unavailable", cause: "timeout" },
    mayHaveChanged: false,
    what: `${what}. There is a newer token now, but too little of the ${String(timeoutMs)} ms was left to send the request again`,
  };
}

function limitOf(timeoutMs: number) {
  let endsAt = performance.now() + timeoutMs;
  return {
    msLeft: (): number => Math.ceil(endsAt - performance.now()),
    outside: async <T>(work: Promise<T>): Promise<T> => {
      const startedAt = performance.now();
      const done = await work;
      endsAt += performance.now() - startedAt;
      return done;
    },
  };
}

/** Sends a request with `sendOnce`, which gets the token and the rest of `timeoutMs`. It sends the request again while that cannot make a change twice, may help and fits into the time, and once more with a newer token when the service refuses the first one. Why it follows these rules is in `docs/adr/0023`. */
export async function withResends<T, R extends Refusal>(
  sendOnce: (msLeft: number, token: string | undefined) => Promise<Verdict<T, R>>,
  { giveToken, isIdempotent, timeoutMs, signal }: Rules,
): Promise<Answered<T, R>> {
  const given = giveToken === undefined ? undefined : await tokenFrom(giveToken, signal);
  if (given?.ok === false) {
    return { ok: false, tries: 0, doubtful: undefined, last: given, isStopped: false };
  }
  let token = given?.token;
  let isRenewed = false;
  const { msLeft, outside } = limitOf(timeoutMs);
  const usualWaitsMs = USUAL_WAITS_MS.values();
  let doubtful: Doubtful | undefined;
  let waitedMs = 0;
  for (let tries = 1; ; tries += 1) {
    const startedAt = performance.now();
    const last = await sendOnce(msLeft(), token);
    const tookMs = performance.now() - startedAt;
    if (last.ok) return last;
    const failed = { ok: false, tries, doubtful, last, isStopped: false } as const;
    if (last.refusal !== undefined) return failed;
    const { reason, what, mayHaveChanged } = last;
    if (reason.reason === "unauthorized") {
      if (giveToken === undefined || token === undefined) return failed;
      if (isRenewed) {
        return { ...failed, last: { ...last, what: `${what}, also with a newer token` } };
      }
      const newer = await outside(tokenFrom(giveToken, signal, token));
      if (signal.aborted) return { ...failed, isStopped: true };
      if (!newer.ok && newer.reason.reason !== "unauthorized") return { ...failed, last: newer };
      if (!newer.ok || newer.token === token) return failed;
      if (msLeft() <= tookMs) return { ...failed, last: tooLate(last, timeoutMs) };
      ({ token } = newer);
      isRenewed = true;
      continue;
    }
    if (mayHaveChanged) {
      if (!isIdempotent || reason.reason !== "unavailable") return failed;
      doubtful = { reason, what };
    }
    const mayPass =
      reason.reason === "rate-limited" ||
      (reason.reason === "unavailable" && reason.cause !== "timeout");
    const { value: usualWaitMs } = mayPass ? usualWaitsMs.next() : { value: undefined };
    if (usualWaitMs === undefined) return failed;
    const waitMs = last.retryAfterMs ?? varied(usualWaitMs);
    waitedMs += waitMs;
    if (waitedMs > LONGEST_WAITING_MS || msLeft() - waitMs <= tookMs) return failed;
    await pause(waitMs, signal);
    if (signal.aborted) return { ...failed, isStopped: true };
    if (msLeft() <= tookMs) return failed;
  }
}

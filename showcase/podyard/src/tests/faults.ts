import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { IncomingMessage } from "node:http";

import { onTestFinished, vi } from "vitest";
import { z } from "zod";

const TIMEOUT_MS = 2000;
const SHORT_TIMEOUT_MS = 300;
export const HOLD_MS = 60_000;
export const SLOW_TEST_MS = 15_000;

/** Makes `podyard` stop waiting long before a reply held for `HOLD_MS`, but after the request has arrived. */
export const TIMEOUT_ENV = { PODYARD_TIMEOUT_MS: String(TIMEOUT_MS) };

export const CLOSED =
  "The connection to the Podcast service closed before its reply arrived (ECONNRESET)";
export const SILENT = "The Podcast service did not reply within 2000 ms";
export const STOPPED = "The request to the Podcast service was stopped before its reply arrived";
export const MAYBE = ", so the request may or may not have been carried out";
const BUSY = "The Podcast service cannot answer now (status 503)";
const LIMITED = "The Podcast service is limiting requests and did not carry this one out";

const TRIES = 3;
export const TRIED = `. The request was tried ${String(TRIES)} times`;
export const TRIED_MAYBE = `${TRIED}, and may or may not have been carried out`;

const TICK_MS = 2;
const HURRIED_TICK_MS = 20;

/** Makes the clock that `podyard` waits by run 10 times as fast, until the test ends. */
export function hurryTheClock(): void {
  if (!vi.isFakeTimers()) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  }
  const ticking = setInterval(() => vi.advanceTimersByTime(HURRIED_TICK_MS), TICK_MS);
  onTestFinished(() => {
    clearInterval(ticking);
    vi.useRealTimers();
  });
}

const NOT_SENT_AGAIN_AFTER: readonly string[] = ["hold-reply", "limit-rate", "garble-reply"];

/** The faults that a request meets until `podyard` gives up, when it is sent again after `fault`. The waits between are hurried. */
export function everyTry<F extends { readonly call: number; readonly kind: string }>(
  fault: F,
): readonly F[] {
  if (NOT_SENT_AGAIN_AFTER.includes(fault.kind)) return [fault];
  hurryTheClock();
  return Array.from({ length: TRIES }, (_, tried) => ({ ...fault, call: fault.call + tried }));
}

/** The faults that lose the reply to a request; `applied` counts the writes that the service applied. */
export const LOST = [
  { fault: { kind: "drop-reply" }, applied: 1, cause: "network", message: CLOSED },
  { fault: { kind: "drop-request" }, applied: 0, cause: "network", message: CLOSED },
  {
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
    applied: 1,
    cause: "timeout",
    message: SILENT,
  },
  {
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "after" },
    applied: 0,
    cause: "timeout",
    message: SILENT,
  },
] as const;

type LostWrite = {
  readonly fault: (typeof LOST)[number]["fault"];
  readonly applied: number;
  readonly repeated: number;
  readonly env: Readonly<Record<string, string>>;
  readonly cause: string;
  readonly message: string;
};

/** What `everyTry` of the faults in `LOST` does to a write that may be repeated. A service that carries out each try applies `repeated` writes. */
export const LOST_REPEATED_WRITES: readonly LostWrite[] = LOST.map((lost) => {
  const { fault, applied, cause, message } = lost;
  const isSentAgain = cause === "network";
  return {
    fault,
    applied,
    repeated: isSentAgain ? applied * TRIES : applied,
    env: isSentAgain ? {} : TIMEOUT_ENV,
    cause,
    message: `${message}${isSentAgain ? TRIED_MAYBE : MAYBE}`,
  };
});

/** What the faults in `LOST` do to a write that must not be repeated. */
export const LOST_WRITES: readonly LostWrite[] = LOST.map((lost) => ({
  ...lost,
  repeated: lost.applied,
  env: lost.cause === "network" ? {} : TIMEOUT_ENV,
  message: `${lost.message}${MAYBE}`,
}));

/** The faults that refuse a request, so that nothing is applied. */
export const REFUSED = [
  {
    fault: { kind: "be-unavailable" },
    code: "UNAVAILABLE",
    message: `${BUSY}${TRIED}`,
    details: { cause: "upstream" },
  },
  {
    fault: { kind: "limit-rate", retryAfterSeconds: 7 },
    code: "RATE_LIMITED",
    message: LIMITED,
    details: { retryAfterMs: 7000 },
  },
] as const;

/** The faults that make a command's only request, a read, fail as `UNAVAILABLE`, when they hit `everyTry` of it. */
export const UNANSWERED_READS = [
  { fault: { kind: "drop-reply" }, env: {}, cause: "network", message: `${CLOSED}${TRIED}` },
  { fault: { kind: "drop-request" }, env: {}, cause: "network", message: `${CLOSED}${TRIED}` },
  {
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
    env: { PODYARD_TIMEOUT_MS: String(SHORT_TIMEOUT_MS) },
    cause: "timeout",
    message: "The Podcast service did not reply within 300 ms",
  },
  { fault: { kind: "be-unavailable" }, env: {}, cause: "upstream", message: `${BUSY}${TRIED}` },
] as const;

/** The faults that make a read before a write fail, when they hit `everyTry` of it. */
export const FAILED_READS = [
  ...LOST.map(({ fault, cause, message }) => ({
    fault,
    env: cause === "network" ? {} : TIMEOUT_ENV,
    code: "UNAVAILABLE",
    message: cause === "network" ? `${message}${TRIED}` : message,
    details: { cause },
  })),
  ...REFUSED.map((refused) => ({ ...refused, env: {} })),
];

const REQUEST_STARTED = "http.server.request.start";
const startedSchema = z.object({ request: z.instanceof(IncomingMessage) });

/** Resolves once a server of this test process has read a whole request to `path`, before it applies or answers it. */
export async function arrival(method: string, path: string): Promise<void> {
  return new Promise((resolve) => {
    const notice = (message: unknown): void => {
      const { request } = startedSchema.parse(message);
      if (request.method === method && request.url === path) request.once("end", resolve);
    };
    subscribe(REQUEST_STARTED, notice);
    onTestFinished(() => void unsubscribe(REQUEST_STARTED, notice));
  });
}

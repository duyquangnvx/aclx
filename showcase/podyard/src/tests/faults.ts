import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { IncomingMessage } from "node:http";

import { onTestFinished } from "vitest";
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
export const WRITER_STOPPED = "podyard stopped waiting for the Podcast service";
export const STOPPED = "The request to the Podcast service was stopped before its reply arrived";
export const MAYBE = ", so the request may or may not have been carried out";
const WRITER_BUSY = "The Podcast service cannot answer now and did not carry the request out";
const BUSY = "The Podcast service cannot answer now (status 503)";
const LIMITED = "The Podcast service is limiting requests and did not carry this one out";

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

const REFUSED_FOR_NOW = {
  fault: { kind: "be-unavailable" },
  code: "UNAVAILABLE",
  details: { cause: "upstream" },
} as const;

const RATE_LIMITED = {
  fault: { kind: "limit-rate", retryAfterSeconds: 7 },
  code: "RATE_LIMITED",
  message: LIMITED,
  details: { retryAfterMs: 7000 },
} as const;

/** What `REFUSED` is for the commands that still write through `writer`. */
export const WRITER_REFUSED = [{ ...REFUSED_FOR_NOW, message: WRITER_BUSY }, RATE_LIMITED] as const;

/** The faults that refuse a request, so that nothing is applied. */
export const REFUSED = [{ ...REFUSED_FOR_NOW, message: BUSY }, RATE_LIMITED] as const;

/** The faults that make a command's only request, a read, fail as `UNAVAILABLE`. */
export const UNANSWERED_READS = [
  { fault: { kind: "drop-reply" }, env: {}, cause: "network", message: CLOSED },
  { fault: { kind: "drop-request" }, env: {}, cause: "network", message: CLOSED },
  {
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
    env: { PODYARD_TIMEOUT_MS: String(SHORT_TIMEOUT_MS) },
    cause: "timeout",
    message: "The Podcast service did not reply within 300 ms",
  },
  { fault: { kind: "be-unavailable" }, env: {}, cause: "upstream", message: BUSY },
] as const;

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

import { z } from "zod";

import { jsonReply } from "./json.ts";
import { exchange, type HttpReply, type HttpRequest, type NoReply } from "./lib/exchange.ts";
import type { ResourceId } from "./resource-id.ts";

const MS_PER_SECOND = 1000;

type Outcome = "not_applied" | "unknown";

type ProblemName =
  | "sender-email-not-verified"
  | "idempotency-key-in-progress"
  | "idempotency-key-reused";

type RefusalStatus = 400 | 403 | 404 | 409 | 410;

type Refusal = RefusalStatus | ProblemName;

type Refused<R extends Refusal, O extends Outcome> = {
  readonly ok: false;
  readonly outcome: O;
  readonly reason: "refused";
  readonly refusal: R;
  readonly message: string;
};

type Refusals = {
  readonly [R in Refusal]: Refused<
    R,
    R extends "idempotency-key-in-progress" ? "unknown" : "not_applied"
  >;
};

/**
 * Why a request has no result, and in `outcome` what that says about the change it asked for. `R` holds what the
 * request lists as `refusals`.
 */
export type Failure<O extends Outcome = Outcome, R extends Refusal = never> =
  | {
      readonly ok: false;
      readonly outcome: O | "not_applied";
      readonly reason: "unavailable";
      readonly cause: "timeout" | "network" | "upstream";
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly outcome: "not_applied";
      readonly reason: "misconfigured";
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly outcome: "not_applied";
      readonly reason: "rate-limited";
      readonly retryAfterMs: number;
    }
  | { readonly ok: false; readonly outcome: "not_applied"; readonly reason: "unauthorized" }
  | {
      readonly ok: false;
      readonly outcome: O;
      readonly reason: "unreadable";
      readonly error: Error;
    }
  | Refusals[R];

export type Result<T, O extends Outcome, R extends Refusal = never> =
  | { readonly ok: true; readonly value: T }
  | Failure<O, R>;

export interface RequestBody {
  readonly type: string;
  readonly content: string | Uint8Array | Blob;
}

type PathSegment =
  | "shows"
  | "episodes"
  | "announcements"
  | "audio"
  | "cover"
  | "transcript"
  | "listener-password"
  | "status"
  | "account"
  | ResourceId;

interface ReadRequest<T, R extends Refusal> {
  readonly path: readonly PathSegment[];
  readonly query?: Readonly<Record<string, string>>;
  readonly anonymous?: boolean;
  readonly reply: (body: Uint8Array) => T;
  readonly refusals?: readonly R[];
}

interface WriteRequest<T, R extends Refusal> extends ReadRequest<T, R> {
  readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
  readonly body?: RequestBody;
  readonly idempotencyKey?: string | undefined;
}

/**
 * Sends each request to the Podcast service once and says what came of it; a `read` changes nothing, so its failures are
 * always `not_applied`. It asks for a token for each request that is not `anonymous`. A request's `path` is encoded here, its `reply` throws on a body it cannot read, and its
 * `refusals` are the statuses, or the names in the types of problem documents, that only this request can get.
 */
export interface ServiceClient {
  readonly read: <T, const R extends RefusalStatus = never>(
    request: ReadRequest<T, R>,
  ) => Promise<Result<T, "not_applied", R>>;
  readonly write: <T, const R extends Refusal = never>(
    request: WriteRequest<T, R>,
  ) => Promise<Result<T, "unknown", R>>;
}

interface Connection {
  readonly url: string;
  readonly token: () => Promise<string>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

const retryAfterSchema = z.string().regex(/^\d+$/u).transform(Number);
const NO_TYPE = "about:blank";
const TYPE_PREFIX = "tag:podcast-service.example,2026:";
const problemOf = jsonReply(z.object({ type: z.string().default(NO_TYPE), detail: z.string() }));

const refusedWith =
  <R extends Refusal, O extends Outcome>(refusal: R, outcome: O) =>
  (message: string): Refused<R, O> => ({ ok: false, outcome, reason: "refused", refusal, message });

const REFUSED: { readonly [R in Refusal]: (message: string) => Refusals[R] } = {
  400: refusedWith(400, "not_applied"),
  403: refusedWith(403, "not_applied"),
  404: refusedWith(404, "not_applied"),
  409: refusedWith(409, "not_applied"),
  410: refusedWith(410, "not_applied"),
  "sender-email-not-verified": refusedWith("sender-email-not-verified", "not_applied"),
  "idempotency-key-in-progress": refusedWith("idempotency-key-in-progress", "unknown"),
  "idempotency-key-reused": refusedWith("idempotency-key-reused", "not_applied"),
};

function documentedRefusal<R extends Refusal>(
  { status, body }: HttpReply,
  refusals: readonly R[],
): Refusals[R] {
  const { type, detail } = problemOf(body);
  const refusal = refusals.find((documented) =>
    type === NO_TYPE ? documented === status : `${TYPE_PREFIX}${documented}` === type,
  );
  if (refusal !== undefined) return REFUSED[refusal](detail);
  throw new Error(`Expected an error that the service documents for this request, got ${type}`);
}

function documentedMeaning<T, R extends Refusal>(
  answer: HttpReply,
  { reply, refusals = [] }: ReadRequest<T, R>,
): Result<T, never, R> {
  const { status, headers, body } = answer;
  if (status >= 200 && status < 300) return { ok: true, value: reply(body) };
  const notApplied = { ok: false, outcome: "not_applied" } as const;
  switch (status) {
    case 401:
      return { ...notApplied, reason: "unauthorized" };
    case 429: {
      const seconds = retryAfterSchema.parse(headers["retry-after"]);
      return { ...notApplied, reason: "rate-limited", retryAfterMs: seconds * MS_PER_SECOND };
    }
    case 503: {
      const message = "The Podcast service cannot answer now and did not carry the request out";
      return { ...notApplied, reason: "unavailable", cause: "upstream", message };
    }
    default:
      return documentedRefusal(answer, refusals);
  }
}

function structuredFieldString(visibleAscii: string): string {
  return `"${visibleAscii.replaceAll(/["\\]/gu, String.raw`\$&`)}"`;
}

function lost<O extends Outcome>(
  cause: "timeout" | "network",
  what: string,
  ifSent: O,
): Failure<O> {
  const doubt = ifSent === "unknown" ? ", so the request may or may not have been carried out" : "";
  return { ok: false, outcome: ifSent, reason: "unavailable", cause, message: `${what}${doubt}` };
}

function unreadable<O extends Outcome>(what: string, cause: unknown, ifSent: O): Failure<O> {
  const error = new Error(`Cannot read the reply to ${what}`, { cause });
  return { ok: false, outcome: ifSent, reason: "unreadable", error };
}

export function createServiceClient({ url, token, ...limits }: Connection): ServiceClient {
  const notAnswered = <O extends Outcome>(
    noReply: NoReply,
    request: string,
    ifSent: O,
  ): Failure<O> => {
    const notApplied = { ok: false, outcome: "not_applied" } as const;
    switch (noReply.kind) {
      case "timeout": {
        const what = `The Podcast service did not reply within ${limits.timeoutMs} ms`;
        return lost("timeout", what, ifSent);
      }
      case "stopped":
        return lost("timeout", "podyard stopped waiting for the Podcast service", ifSent);
      case "not-sent": {
        const message = "podyard stopped before it sent the request to the Podcast service";
        return { ...notApplied, reason: "unavailable", cause: "timeout", message };
      }
      case "connection-lost": {
        const what = `The connection to the Podcast service closed before its reply arrived (${noReply.reason})`;
        return lost("network", what, ifSent);
      }
      case "not-connected": {
        const message = `Cannot connect to the Podcast service at ${url} (${noReply.reason})`;
        return { ...notApplied, reason: "unavailable", cause: "network", message };
      }
      case "not-secure": {
        const message = `Cannot make a secure connection to the Podcast service at ${url} (${noReply.reason}). Ask the user to check the URL and the service's certificate`;
        return { ...notApplied, reason: "misconfigured", message };
      }
      case "not-http":
        return unreadable(`${request} as HTTP`, noReply.error, ifSent);
    }
  };

  const send = async <T, R extends Refusal, O extends Outcome>(
    request: ReadRequest<T, R>,
    init: HttpRequest,
    ifSent: O,
  ): Promise<Result<T, O, R>> => {
    const target = new URL(`${url}/${request.path.map(encodeURIComponent).join("/")}`);
    target.search = new URLSearchParams(request.query).toString();
    const authorization =
      request.anonymous === true ? {} : { authorization: `Bearer ${await token()}` };
    const headers = { ...init.headers, ...authorization };
    const answer = await exchange(target, { ...init, headers }, limits);
    const sent = `${init.method} ${target.href}`;
    if (answer.kind !== "reply") return notAnswered(answer, sent, ifSent);
    try {
      return documentedMeaning(answer, request);
    } catch (cause) {
      return unreadable(`${sent}, status ${answer.status}`, cause, ifSent);
    }
  };

  return {
    read: async (request) => send(request, { method: "GET", headers: {} }, "not_applied"),
    write: async ({ method, body, idempotencyKey, ...request }) => {
      const headers = {
        ...(body === undefined ? {} : { "content-type": body.type }),
        ...(idempotencyKey === undefined
          ? {}
          : { "idempotency-key": structuredFieldString(idempotencyKey) }),
      };
      const init = { method, headers, ...(body === undefined ? {} : { body: body.content }) };
      return send(request, init, "unknown");
    },
  };
}

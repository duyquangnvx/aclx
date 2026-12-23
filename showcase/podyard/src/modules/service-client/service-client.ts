import { z } from "zod";

import { jsonReply } from "./json.ts";
import { exchange, type HttpReply, type HttpRequest, type NoReply } from "./lib/exchange.ts";
import type { ResourceId } from "./resource-id.ts";

const MS_PER_SECOND = 1000;

type Outcome = "not_applied" | "unknown";

type Refused<S extends number> = {
  readonly ok: false;
  readonly outcome: "not_applied";
  readonly reason: "refused";
  readonly status: S;
  readonly message: string;
};

type EachRefused<S extends number> = S extends number ? Refused<S> : never;

/**
 * Why a request has no result, and in `outcome` what that says about the change it asked for. `S` holds the statuses
 * the request lists as `refusals`.
 */
export type Failure<O extends Outcome = Outcome, S extends number = never> =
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
  | EachRefused<S>;

export type Result<T, O extends Outcome, S extends number = never> =
  | { readonly ok: true; readonly value: T }
  | Failure<O, S>;

export interface RequestBody {
  readonly type: string;
  readonly content: string | Uint8Array | Blob;
}

type PathSegment = "shows" | "episodes" | "audio" | "cover" | "transcript" | ResourceId;

interface ReadRequest<T, S extends number> {
  readonly path: readonly PathSegment[];
  readonly query?: Readonly<Record<string, string>>;
  readonly reply: (body: Uint8Array) => T;
  readonly refusals?: readonly S[];
}

interface WriteRequest<T, S extends number> extends ReadRequest<T, S> {
  readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
  readonly body?: RequestBody;
}

/**
 * Sends each request to the Podcast service once, and says what its reply, or the lack of one, means; a `read` changes
 * nothing, so its failures are always `not_applied`. In a request, `path` holds segments that are not encoded yet,
 * `refusals` the statuses that only this request can get, and `reply` reads the body of a success or throws.
 */
export interface ServiceClient {
  readonly read: <T, const S extends number = never>(
    request: ReadRequest<T, S>,
  ) => Promise<Result<T, "not_applied", S>>;
  readonly write: <T, const S extends number = never>(
    request: WriteRequest<T, S>,
  ) => Promise<Result<T, "unknown", S>>;
}

interface Connection {
  readonly url: string;
  readonly token: string;
  readonly timeoutMs: number;
}

const retryAfterSchema = z.string().regex(/^\d+$/u).transform(Number);
const problemOf = jsonReply(z.object({ detail: z.string() }));

function refused<S extends number>(status: S, message: string): EachRefused<S>;
function refused(status: number, message: string): Refused<number> {
  return { ok: false, outcome: "not_applied", reason: "refused", status, message };
}

function documentedMeaning<T, S extends number>(
  { status, headers, body }: HttpReply,
  { reply, refusals = [] }: ReadRequest<T, S>,
): Result<T, never, S> {
  if (status >= 200 && status < 300) return { ok: true, value: reply(body) };
  const refusal = refusals.find((documented) => documented === status);
  if (refusal !== undefined) return refused(refusal, problemOf(body).detail);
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
      throw new Error("Expected a status that the service documents for this request");
  }
}

export function createServiceClient({ url, token, timeoutMs }: Connection): ServiceClient {
  const notAnswered = <O extends Outcome>({ cause, sent }: NoReply, ifSent: O): Failure<O> => {
    const failure = { ok: false, reason: "unavailable", cause } as const;
    if (!sent) {
      const message = `Cannot connect to the Podcast service at ${url}`;
      return { ...failure, outcome: "not_applied", message };
    }
    const what =
      cause === "timeout"
        ? `The Podcast service did not reply within ${timeoutMs} ms`
        : "The connection to the Podcast service closed before its reply arrived";
    const message =
      ifSent === "unknown" ? `${what}, so the request may or may not have been carried out` : what;
    return { ...failure, outcome: ifSent, message };
  };

  const send = async <T, S extends number, O extends Outcome>(
    request: ReadRequest<T, S>,
    init: HttpRequest,
    ifSent: O,
  ): Promise<Result<T, O, S>> => {
    const target = new URL(`${url}/${request.path.map(encodeURIComponent).join("/")}`);
    target.search = new URLSearchParams(request.query).toString();
    const headers = { ...init.headers, authorization: `Bearer ${token}` };
    const answer = await exchange(target, { ...init, headers }, timeoutMs);
    if (answer.kind === "no-reply") return notAnswered(answer, ifSent);
    try {
      return documentedMeaning(answer, request);
    } catch (cause) {
      const what = `Cannot read the reply to ${init.method} ${target.href}, status ${answer.status}`;
      const error = new Error(what, { cause });
      return { ok: false, outcome: ifSent, reason: "unreadable", error };
    }
  };

  return {
    read: async (request) => send(request, { method: "GET", headers: {} }, "not_applied"),
    write: async ({ method, body, ...request }) => {
      const init =
        body === undefined
          ? { method, headers: {} }
          : { method, headers: { "content-type": body.type }, body: body.content };
      return send(request, init, "unknown");
    },
  };
}

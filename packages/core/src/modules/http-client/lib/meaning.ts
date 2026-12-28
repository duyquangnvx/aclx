import { z } from "zod";

import type { Refusal, RefusedAs, Unanswered } from "../failure.ts";
import { shownAddress } from "./address.ts";
import type { HttpReply, HttpRequest, NoReply } from "../../exchange/exchange.ts";
import { retryAfterMsOf } from "./retry-after.ts";

type ReplyReader<T> = z.core.$ZodType<T> | ((body: Uint8Array, headers: Headers) => T);

/** Reads the name and the message of a Refusal, or throws when it cannot. */
export type ErrorReader = (
  body: Uint8Array,
  headers: Headers,
) => { readonly name?: string | undefined; readonly message?: string | undefined };

export type Expected<T, R extends Refusal> = {
  readonly reply: ReplyReader<T>;
  readonly refusals?: readonly R[];
};

/** What the messages say about the client: `service` as its name reads inside a sentence, and `url` as it may be shown. */
export type Told = {
  readonly service: string;
  readonly url: string;
  readonly timeoutMs: number;
  readonly readError: ErrorReader;
  readonly notAppliedStatuses: readonly number[];
};

/** What a request that was sent once came to without a result or a refusal. `mayHaveChanged` says whether the service can have carried it out when it changes something, `advice` is a sentence for a person, and `retryAfterMs` is the wait that the service asks for. */
export type NoAnswer = {
  readonly ok: false;
  readonly reason: Unanswered;
  readonly mayHaveChanged: boolean;
  readonly what: string;
  readonly advice?: string;
  readonly retryAfterMs?: number | null;
  readonly refusal?: undefined;
};

type Declined<R extends Refusal> = {
  readonly ok: false;
  readonly refusal: number | string;
  readonly reason: RefusedAs<R> | { readonly reason: "unexpected"; readonly error: Error };
  readonly what: string;
};

/** What a request that was sent once came to without a result. When it was declined, it has a `refusal`, whose `error` is to be thrown if nobody expected it, unless an earlier try can be the cause. */
export type NoResult<R extends Refusal> = NoAnswer | Declined<R>;

/** What sending a request once came to. */
export type Verdict<T, R extends Refusal> = { readonly ok: true; readonly value: T } | NoResult<R>;

const UNAUTHORIZED = 401;
const PROXY_AUTHENTICATION_REQUIRED = 407;
const REQUEST_TIMEOUT = 408;
const TOO_MANY_REQUESTS = 429;
const REDIRECTS_OF_AN_UNDONE_REQUEST: readonly number[] = [307, 308];
const NO_TYPE = "about:blank";

const memberSchema = z.string().min(1).optional().catch(undefined);
const problemSchema = z.object({ type: memberSchema, title: memberSchema, detail: memberSchema });

function jsonIn(body: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
}

class NotAnError extends Error {}

/** Reads a problem document (RFC 9457), which ignores a member that is empty or of the wrong type. */
export function readProblem(body: Uint8Array): ReturnType<ErrorReader> {
  try {
    const { type = NO_TYPE, title, detail } = problemSchema.parse(jsonIn(body));
    return { name: type === NO_TYPE ? undefined : type, message: detail ?? title };
  } catch (cause) {
    throw new NotAnError(
      "Expected a JSON object such as a problem document (RFC 9457); a wrong URL gives something else, and for a service that does too, give createHttpClient() a readError",
      { cause },
    );
  }
}

function starting(sentence: string): string {
  return sentence.replace(/^the /u, "The ");
}

type Asked = Pick<HttpRequest, "method" | "address">;

function nameOf({ method, address }: Asked): string {
  return `${method} ${shownAddress(address)}`;
}

function unreadable(what: string, cause: unknown): Error {
  const advice = cause instanceof NotAnError ? `. ${cause.message}` : "";
  return new Error(`Cannot read the reply to ${what}${advice}`, { cause });
}

function refusedByProxy(status: number, service: string): NoAnswer {
  return {
    ok: false,
    reason: { reason: "misconfigured", cause: "network" },
    mayHaveChanged: false,
    what: `A proxy did not let the request to ${service} through (status ${String(status)})`,
    advice: "Ask the user to check the proxy and what it allows",
  };
}

/** Says why there is no reply. A reply that is no HTTP is thrown. */
export function meaningOfNoReply(
  noReply: NoReply,
  asked: Asked,
  { service, url, timeoutMs }: Told,
): NoAnswer {
  switch (noReply.kind) {
    case "timeout": {
      const within = `within ${String(timeoutMs)} ms`;
      const what = noReply.reached
        ? starting(`${service} did not reply ${within}`)
        : `There was no connection to ${service} at ${url} ${within}`;
      const reason = { reason: "unavailable", cause: "timeout" } as const;
      return { ok: false, reason, mayHaveChanged: noReply.reached, what };
    }
    case "stopped": {
      const before = noReply.reached ? "its reply arrived" : "it was sent";
      const what = `The request to ${service} was stopped before ${before}`;
      const reason = { reason: "unavailable", cause: "timeout" } as const;
      return { ok: false, reason, mayHaveChanged: noReply.reached, what };
    }
    case "connection-lost": {
      const what = `The connection to ${service} closed before its reply arrived (${noReply.reason})`;
      const reason = { reason: "unavailable", cause: "network" } as const;
      return { ok: false, reason, mayHaveChanged: true, what };
    }
    case "not-connected": {
      const what = `Cannot connect to ${service} at ${url} (${noReply.reason})`;
      const reason = { reason: "unavailable", cause: "network" } as const;
      return { ok: false, reason, mayHaveChanged: false, what };
    }
    case "refused-by-proxy":
      return refusedByProxy(noReply.status, service);
    case "not-secure":
      return {
        ok: false,
        reason: { reason: "misconfigured", cause: "network" },
        mayHaveChanged: noReply.reached,
        what: `Cannot make a secure connection to ${service} at ${url} (${noReply.reason})`,
        advice: "Ask the user to check the URL and the certificates",
      };
    case "not-http":
      throw new Error(`Cannot read the reply to ${nameOf(asked)} as HTTP`, {
        cause: noReply.error,
      });
  }
}

function redirected(
  { status, headers }: HttpReply,
  { address }: HttpRequest,
  { service, url }: Told,
): NoAnswer {
  const target = URL.parse(headers.get("location") ?? "", address);
  const isUsable = headers.has("location") && target !== null && /^https?:$/u.test(target.protocol);
  const answered = isUsable
    ? `answered with a redirect to ${shownAddress(target)} (status ${String(status)}), and none is followed`
    : `sent no result, and named no usable address for it (status ${String(status)})`;
  return {
    ok: false,
    reason: { reason: "misconfigured", cause: "upstream" },
    mayHaveChanged: !REDIRECTS_OF_AN_UNDONE_REQUEST.includes(status),
    what: starting(`${service} ${answered}`),
    advice: `Ask the user to check the URL ${url}`,
  };
}

function unauthorized({ headers }: HttpRequest, { service }: Told): NoAnswer {
  const what = headers.has("authorization")
    ? `${service} does not accept the credentials of this request (status 401)`
    : `${service} wants credentials, and this request had none (status 401)`;
  const reason = { reason: "unauthorized" } as const;
  return { ok: false, reason, mayHaveChanged: false, what: starting(what) };
}

function unexpected(what: string, status: number, named = ""): Error {
  return new Error(
    `Expected a Refusal that the request lists in reply to ${what}, got status ${String(status)}${named}`,
  );
}

type WholeReply = Omit<HttpReply, "body"> & { readonly body: Uint8Array };

function refusedAs<R extends Refusal>(refusal: R): RefusedAs<R> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `RefusedAs` distributes over the listed Refusals, which TypeScript cannot follow for a type parameter.
  return { reason: "refused", refusal, outcome: "not_applied" } as RefusedAs<R>;
}

function declined<R extends Refusal>(
  { status, headers, body }: WholeReply,
  request: HttpRequest,
  refusals: readonly R[],
  { service, readError }: Told,
): Declined<R> {
  const asked = nameOf(request);
  const unexplained = starting(`${service} refused the request (status ${String(status)})`);
  let problem: ReturnType<ErrorReader>;
  try {
    problem = readError(body, headers);
  } catch (cause) {
    const error = unreadable(`${asked}, status ${String(status)}`, cause);
    return {
      ok: false,
      refusal: status,
      reason: { reason: "unexpected", error },
      what: unexplained,
    };
  }
  const { name, message: what = unexplained } = problem;
  const refusal = name ?? status;
  const expected = refusals.find((each) => each === refusal);
  if (expected !== undefined) return { ok: false, refusal, reason: refusedAs(expected), what };
  const named =
    name === undefined
      ? ""
      : ` with the name ${JSON.stringify(name)}. A named error goes by its name alone: list the name in refusals, or give createHttpClient() a readError that returns no name for it`;
  const error = unexpected(asked, status, named);
  return { ok: false, refusal, reason: { reason: "unexpected", error }, what };
}

function meaningOfStatus(answer: HttpReply, request: HttpRequest, told: Told): NoAnswer | null {
  const { status, headers } = answer;
  const { service, notAppliedStatuses } = told;
  const unavailable = { reason: "unavailable", cause: "upstream" } as const;
  switch (status) {
    case UNAUTHORIZED:
      return unauthorized(request, told);
    case PROXY_AUTHENTICATION_REQUIRED:
      return refusedByProxy(status, service);
    case REQUEST_TIMEOUT: {
      const what = starting(
        `${service} did not receive the whole request in time (status ${String(status)})`,
      );
      return { ok: false, reason: unavailable, mayHaveChanged: false, what };
    }
    case TOO_MANY_REQUESTS: {
      const what = starting(`${service} is limiting requests and did not carry this one out`);
      const reason = { reason: "rate-limited", retryAfterMs: retryAfterMsOf(headers) } as const;
      return { ok: false, reason, mayHaveChanged: false, what };
    }
  }
  if (status >= 300 && status < 400) return redirected(answer, request, told);
  if (status >= 100 && status < 500) return null;
  const what = starting(`${service} cannot answer now (status ${String(status)})`);
  const mayHaveChanged = !notAppliedStatuses.includes(status);
  return { ok: false, reason: unavailable, mayHaveChanged, what };
}

/** Says what a reply means for the request. A result that cannot be read is thrown. */
export function meaningOf<T, R extends Refusal>(
  answer: HttpReply,
  request: HttpRequest,
  { reply, refusals = [] }: Expected<T, R>,
  told: Told,
): Verdict<T, R> {
  const noResult = meaningOfStatus(answer, request, told);
  if (noResult !== null) return { ...noResult, retryAfterMs: retryAfterMsOf(answer.headers) };
  const { status, headers, body } = answer;
  if (!(body instanceof Uint8Array)) {
    return { ...meaningOfNoReply(body, request, told), mayHaveChanged: true };
  }
  if (status < 200) throw unexpected(nameOf(request), status);
  if (status >= 400) return declined({ ...answer, body }, request, refusals, told);
  try {
    const value = typeof reply === "function" ? reply(body, headers) : z.parse(reply, jsonIn(body));
    return { ok: true, value };
  } catch (cause) {
    throw unreadable(`${nameOf(request)}, status ${String(status)}`, cause);
  }
}

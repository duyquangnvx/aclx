import { z } from "zod";

import type { HttpFailure, Reason, Refusal, RequestOutcome } from "../failure.ts";
import { shownAddress } from "./address.ts";
import type { HttpReply, HttpRequest, NoReply } from "./exchange.ts";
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

type NoResult<R extends Refusal = never> = {
  readonly ok: false;
  readonly reason: Reason<R>;
  readonly mayHaveChanged: boolean;
  readonly what: string;
  readonly advice?: string;
};

/** What sending a request once came to. Without a result, `mayHaveChanged` says whether the service can have carried out a request that changes something, and `advice` is a sentence for a person. */
export type Verdict<T, R extends Refusal> = { readonly ok: true; readonly value: T } | NoResult<R>;

const DOUBT = ", so the request may or may not have been carried out";

/** Says what a request without a result means to its caller. `ifCarriedOut` is the outcome when the service can have carried it out, which changes nothing for a `read`. */
export function failureOf<R extends Refusal, O extends RequestOutcome>(
  { reason, mayHaveChanged, what, advice }: NoResult<R>,
  ifCarriedOut: O,
): HttpFailure<R, O> {
  const outcome = mayHaveChanged ? ifCarriedOut : "not_applied";
  const said = outcome === "unknown" ? `${what}${DOUBT}` : what;
  const message = advice === undefined ? said : `${said}. ${advice}`;
  return { ...reason, ok: false, outcome, message };
}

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

function reading<T>(what: string, read: () => T): T {
  try {
    return read();
  } catch (cause) {
    const advice = cause instanceof NotAnError ? `. ${cause.message}` : "";
    throw new Error(`Cannot read the reply to ${what}${advice}`, { cause });
  }
}

function refusedByProxy(status: number, service: string): NoResult {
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
): NoResult {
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
): NoResult {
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

function unauthorized({ headers }: HttpRequest, { service }: Told): NoResult {
  const what = headers.has("authorization")
    ? `${service} does not accept the credentials of this request (status 401)`
    : `${service} wants credentials, and this request had none (status 401)`;
  const reason = { reason: "unauthorized" } as const;
  return { ok: false, reason, mayHaveChanged: false, what: starting(what) };
}

function refusedWith<R extends Refusal>(refusal: R, what: string): NoResult<R> {
  const reason = { reason: "refused", refusal } as const;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Reason` distributes over the listed Refusals, which TypeScript cannot follow for a type parameter.
  return { ok: false, reason: reason as Reason<R>, mayHaveChanged: false, what };
}

function unexpected(what: string, status: number, named = ""): Error {
  return new Error(
    `Expected a Refusal that the request lists in reply to ${what}, got status ${String(status)}${named}`,
  );
}

type WholeReply = Omit<HttpReply, "body"> & { readonly body: Uint8Array };

function listed<R extends Refusal>(
  { status, headers, body }: WholeReply,
  request: HttpRequest,
  refusals: readonly R[],
  { service, readError }: Told,
): NoResult<R> {
  const what = nameOf(request);
  const { name, message } = reading(`${what}, status ${String(status)}`, () =>
    readError(body, headers),
  );
  const refusal = refusals.find((each) => each === (name ?? status));
  if (refusal !== undefined) {
    const unexplained = starting(`${service} refused the request (status ${String(status)})`);
    return refusedWith(refusal, message ?? unexplained);
  }
  const named =
    name === undefined
      ? ""
      : ` with the name ${JSON.stringify(name)}. A named error goes by its name alone: list the name in refusals, or give createHttpClient() a readError that returns no name for it`;
  throw unexpected(what, status, named);
}

function meaningOfStatus(answer: HttpReply, request: HttpRequest, told: Told): NoResult | null {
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

/** Says what a reply means for the request. One that cannot be read, or that nobody expects, is thrown. */
export function meaningOf<T, R extends Refusal>(
  answer: HttpReply,
  request: HttpRequest,
  { reply, refusals = [] }: Expected<T, R>,
  told: Told,
): Verdict<T, R> {
  const noResult = meaningOfStatus(answer, request, told);
  if (noResult !== null) return noResult;
  const { status, headers, body } = answer;
  if (!(body instanceof Uint8Array)) {
    return { ...meaningOfNoReply(body, request, told), mayHaveChanged: true };
  }
  if (status < 200) throw unexpected(nameOf(request), status);
  if (status >= 400) return listed({ ...answer, body }, request, refusals, told);
  const value = reading(`${nameOf(request)}, status ${String(status)}`, () =>
    typeof reply === "function" ? reply(body, headers) : z.parse(reply, jsonIn(body)),
  );
  return { ok: true, value };
}

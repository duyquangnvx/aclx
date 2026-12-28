import { z } from "zod";

import type { HttpFailure, HttpResult, Refusal, Refused } from "../failure.ts";
import { shownAddress } from "./address.ts";
import type { HttpReply, HttpRequest, NoReply } from "./exchange.ts";
import { retryAfterMsOf } from "./retry-after.ts";

/** Reads a successful reply: with a schema for JSON, or with a function of the bytes and the headers. */
export type ReplyReader<T> = z.core.$ZodType<T> | ((body: Uint8Array, headers: Headers) => T);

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
};

const UNAUTHORIZED = 401;
const TOO_MANY_REQUESTS = 429;
const NO_TYPE = "about:blank";

const NOT_APPLIED = { ok: false, outcome: "not_applied" } as const;

const problemSchema = z.object({
  type: z.string().optional().catch(undefined),
  title: z.string().optional().catch(undefined),
  detail: z.string().optional().catch(undefined),
});

function jsonIn(body: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
}

class NotAnError extends Error {}

/** Reads a problem document (RFC 9457), which ignores a member of the wrong type. */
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

/** Says why there is no reply. A reply that is no HTTP is thrown. */
export function meaningOfNoReply(
  noReply: NoReply,
  asked: Asked,
  { service, url, timeoutMs }: Told,
): HttpFailure {
  const unavailable = { ...NOT_APPLIED, reason: "unavailable" } as const;
  switch (noReply.kind) {
    case "timeout": {
      const message = starting(`${service} did not reply within ${String(timeoutMs)} ms`);
      return { ...unavailable, cause: "timeout", message };
    }
    case "stopped": {
      const message = `The request to ${service} was stopped before its reply arrived`;
      return { ...unavailable, cause: "timeout", message };
    }
    case "not-sent": {
      const message = `The request to ${service} was stopped before it was sent`;
      return { ...unavailable, cause: "timeout", message };
    }
    case "connection-lost": {
      const message = `The connection to ${service} closed before its reply arrived (${noReply.code})`;
      return { ...unavailable, cause: "network", message };
    }
    case "not-connected": {
      const message = `Cannot connect to ${service} at ${url} (${noReply.code})`;
      return { ...unavailable, cause: "network", message };
    }
    case "not-secure": {
      const message = `Cannot make a secure connection to ${service} at ${url} (${noReply.code}). Ask the user to check the URL and the service's certificate`;
      return { ...NOT_APPLIED, reason: "misconfigured", cause: "network", message };
    }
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
): HttpFailure {
  const target = URL.parse(headers.get("location") ?? "", address);
  const isUsable = headers.has("location") && target !== null && /^https?:$/u.test(target.protocol);
  const where = isUsable ? shownAddress(target) : "no usable address";
  const message = starting(
    `${service} answered with a redirect to ${where} (status ${String(status)}), and none is followed. Ask the user to check the URL ${url}`,
  );
  return { ...NOT_APPLIED, reason: "misconfigured", cause: "upstream", message };
}

function unauthorized({ headers }: HttpRequest, { service }: Told): HttpFailure {
  const message = headers.has("authorization")
    ? `${service} does not accept the credentials of this request (status 401)`
    : `${service} wants credentials, and this request had none (status 401)`;
  return { ...NOT_APPLIED, reason: "unauthorized", message: starting(message) };
}

function refusedWith<R extends Refusal>(refusal: R, message: string): Refused<R> {
  const refused = { ...NOT_APPLIED, reason: "refused", refusal, message } as const;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Refused` distributes over the listed Refusals, which TypeScript cannot follow for a type parameter.
  return refused as Refused<R>;
}

function unexpected(what: string, status: number, named = ""): Error {
  return new Error(
    `Expected a Refusal that the request lists in reply to ${what}, got status ${String(status)}${named}`,
  );
}

function listed<R extends Refusal>(
  { status, headers, body }: HttpReply,
  request: HttpRequest,
  refusals: readonly R[],
  { service, readError }: Told,
): Refused<R> {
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

/** Says what a reply means for the request. One that cannot be read, or that nobody expects, is thrown. */
export function meaningOf<T, R extends Refusal>(
  answer: HttpReply,
  request: HttpRequest,
  { reply, refusals = [] }: Expected<T, R>,
  told: Told,
): HttpResult<T, R> {
  const { status, headers, body } = answer;
  switch (Math.trunc(status / 100)) {
    case 2: {
      const value = reading(`${nameOf(request)}, status ${String(status)}`, () =>
        typeof reply === "function" ? reply(body, headers) : z.parse(reply, jsonIn(body)),
      );
      return { ok: true, value };
    }
    case 3:
      return redirected(answer, request, told);
    case 4: {
      if (status === UNAUTHORIZED) return unauthorized(request, told);
      if (status !== TOO_MANY_REQUESTS) return listed(answer, request, refusals, told);
      const message = starting(
        `${told.service} is limiting requests and did not carry this one out`,
      );
      const retryAfterMs = retryAfterMsOf(headers);
      return { ...NOT_APPLIED, reason: "rate-limited", retryAfterMs, message };
    }
    case 5: {
      const message = starting(`${told.service} cannot answer now (status ${String(status)})`);
      return { ...NOT_APPLIED, reason: "unavailable", cause: "upstream", message };
    }
    default:
      throw unexpected(nameOf(request), status);
  }
}

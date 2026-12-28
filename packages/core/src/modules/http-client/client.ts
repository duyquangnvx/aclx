import type { HttpResult, Refusal, RequestOutcome } from "./failure.ts";
import { baseAddress, type Query, requestAddress } from "./lib/address.ts";
import { type EncodedBody, encodedBody, type RequestBody } from "./lib/body.ts";
import { exchange } from "./lib/exchange.ts";
import {
  type ErrorReader,
  type Expected,
  failureOf,
  meaningOf,
  meaningOfNoReply,
  readProblem,
  type Verdict,
} from "./lib/meaning.ts";

function setHeader(headers: Headers, name: string, value: string): void {
  try {
    headers.set(name, value);
  } catch {
    // oxlint-disable-next-line eslint/preserve-caught-error -- The message of the caught error repeats the value, which can be a token.
    throw new TypeError(
      `A request expected its header '${name}' to be text that HTTP can send, without a line break inside`,
    );
  }
}

const LONGEST_TIMEOUT_MS = 2 ** 31 - 1;

type ServerErrorStatus = 500 | 501 | 502 | 503 | 504 | 505 | 506 | 507 | 508 | 510 | 511;

type HttpClientOptions = {
  readonly service: string;
  readonly url: string;
  readonly token?: () => Promise<string>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
  readonly readError?: ErrorReader;
  readonly notAppliedStatuses?: readonly ServerErrorStatus[];
};

type Request<T, R extends Refusal> = Expected<T, R> & {
  readonly path: readonly string[];
  readonly query?: Query;
  readonly token?: false;
};

type ReadRequest<T, R extends Refusal> = Request<T, R> &
  (
    | { readonly method?: "GET"; readonly body?: undefined }
    | { readonly method: "POST"; readonly body?: RequestBody }
  );

type WriteRequest<T, R extends Refusal> = Request<T, R> & {
  readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
  readonly body?: RequestBody;
  readonly idempotencyKey?: string | undefined;
};

/** Sends requests to one service, each of them once. A `read` changes nothing, whatever its method, and the `outcome` of a failed `write` says whether the change was made. What nobody expects is thrown: a reply that cannot be read, a client error that the request does not list in `refusals`, and a path that cannot be sent. */
export interface HttpClient {
  readonly read: <T, const R extends Refusal = never>(
    request: ReadRequest<T, R>,
  ) => Promise<HttpResult<T, R>>;
  readonly write: <T, const R extends Refusal = never>(
    request: WriteRequest<T, R>,
  ) => Promise<HttpResult<T, R, "unknown">>;
}

type Sending = {
  readonly method: string;
  readonly path: readonly string[];
  readonly query?: Query;
  readonly token?: false;
  readonly body?: RequestBody | undefined;
  readonly idempotencyKey?: string | undefined;
};

const PRINTABLE_ASCII = /^[ -~]+$/u;

function structuredFieldString(idempotencyKey: string): string {
  if (!PRINTABLE_ASCII.test(idempotencyKey)) {
    throw new TypeError(
      "A request expected its idempotencyKey to be printable ASCII characters, at least one",
    );
  }
  return `"${idempotencyKey.replaceAll(/["\\]/gu, String.raw`\$&`)}"`;
}

function checkTimeout(timeoutMs: number): void {
  if (Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= LONGEST_TIMEOUT_MS) return;
  throw new TypeError(
    `createHttpClient() expected timeoutMs to be a whole number from 1 to ${String(LONGEST_TIMEOUT_MS)}, got ${String(timeoutMs)}`,
  );
}

/** Makes an HTTP client for the Dependencies of an app, as `docs/http.md` of this package shows, and sends nothing yet. `service` is a name as it reads inside a sentence, such as `the Podcast service`, and `timeoutMs` limits one request, from its connection to the last byte of the reply. `notAppliedStatuses` are those after which the service promises that it changed nothing. */
export function createHttpClient(options: HttpClientOptions): HttpClient {
  const { service, token, headers: fixed = {}, timeoutMs, signal } = options;
  const url = baseAddress(options.url);
  checkTimeout(timeoutMs);
  const told = {
    service,
    url,
    timeoutMs,
    readError: options.readError ?? readProblem,
    notAppliedStatuses: options.notAppliedStatuses ?? [],
  };

  const headersOf = async (
    { token: withToken, idempotencyKey }: Sending,
    body: EncodedBody | undefined,
  ): Promise<Headers | null> => {
    const headers = new Headers({ "accept-encoding": "identity" });
    if (body?.usualType !== undefined) headers.set("content-type", body.usualType);
    for (const [name, value] of Object.entries(fixed)) setHeader(headers, name, value);
    if (body?.ownType !== undefined) headers.set("content-type", body.ownType);
    if (idempotencyKey !== undefined)
      headers.set("idempotency-key", structuredFieldString(idempotencyKey));
    if (token === undefined || withToken === false) return headers;
    try {
      setHeader(headers, "authorization", `Bearer ${await token()}`);
      return headers;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    }
  };

  const sendOnce = async <T, R extends Refusal>(
    sending: Sending,
    expected: Expected<T, R>,
  ): Promise<Verdict<T, R>> => {
    const { method, path, query = {} } = sending;
    const asked = { method, address: requestAddress(url, path, query) };
    const body = sending.body === undefined ? undefined : encodedBody(sending.body);
    const headers = await headersOf(sending, body);
    if (headers === null) {
      return meaningOfNoReply({ kind: "stopped", reached: false }, asked, told);
    }
    const request = { ...asked, headers, body };
    const answer = await exchange(request, { timeoutMs, signal });
    return answer.kind === "reply"
      ? meaningOf(answer, request, expected, told)
      : meaningOfNoReply(answer, asked, told);
  };

  const send = async <T, R extends Refusal, O extends RequestOutcome>(
    request: Sending & Expected<T, R>,
    ifCarriedOut: O,
  ): Promise<HttpResult<T, R, O>> => {
    const verdict = await sendOnce(request, request);
    return verdict.ok ? verdict : failureOf(verdict, ifCarriedOut);
  };

  return {
    read: async (request) => send({ method: "GET", ...request }, "not_applied"),
    write: async (request) => send(request, "unknown"),
  };
}

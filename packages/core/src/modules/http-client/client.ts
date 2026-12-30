import type { GiveToken } from "../definition/auth.ts";
import type { HttpResult, Refusal, RequestOutcome } from "./failure.ts";
import { baseAddress, type Query, requestAddress } from "./lib/address.ts";
import { type EncodedBody, encodedBody, type RequestBody } from "./lib/body.ts";
import { exchange } from "../exchange/exchange.ts";
import {
  type ErrorReader,
  type Expected,
  meaningOf,
  meaningOfNoReply,
  readProblem,
  type Verdict,
} from "./lib/meaning.ts";
import { withResends } from "./lib/resends.ts";
import { failureOf } from "./lib/wording.ts";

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
  readonly token?: GiveToken;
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
  readonly idempotent?: boolean;
};

type ReadRequest<T, R extends Refusal, B extends object> = Request<T, R> &
  (
    | { readonly method?: "GET"; readonly body?: undefined }
    | { readonly method: "POST"; readonly body?: RequestBody<B> }
  );

type WriteRequest<T, R extends Refusal, B extends object> = Request<T, R> & {
  readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
  readonly body?: RequestBody<B>;
  readonly idempotencyKey?: string | undefined;
};

/** Sends requests to one service: `read` for one that changes nothing, whatever its method, and `write` for one that does, and sends one again after a short outage when that cannot make a change twice, and with a newer token when the service refuses the first one. A failure that is no bug is returned, and everything else is thrown, such as a reply that cannot be read or a client error that the request does not list in `refusals`. */
export interface HttpClient {
  readonly read: <T, const R extends Refusal = never, B extends object = object>(
    request: ReadRequest<T, R, B>,
  ) => Promise<HttpResult<T, R>>;
  readonly write: <T, const R extends Refusal = never, B extends object = object>(
    request: WriteRequest<T, R, B>,
  ) => Promise<HttpResult<T, R, "unknown">>;
}

type Sending = {
  readonly method: string;
  readonly path: readonly string[];
  readonly query?: Query;
  readonly token?: false;
  readonly idempotent?: boolean;
  readonly body?: object | undefined;
  readonly idempotencyKey?: string | undefined;
};

const IDEMPOTENT_METHODS: readonly string[] = ["PUT", "DELETE"];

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

/** Makes an HTTP client for the Dependencies of an app, and sends nothing yet. What each option means is in `docs/connect.md` of this package, and how to send a request in `docs/http.md`. */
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

  const headersOf = (
    { idempotencyKey }: Sending,
    body: EncodedBody | undefined,
    bearer: string | undefined,
  ): Headers => {
    const headers = new Headers();
    if (body?.usualType !== undefined) headers.set("content-type", body.usualType);
    for (const [name, value] of Object.entries(fixed)) setHeader(headers, name, value);
    if (body?.ownType !== undefined) headers.set("content-type", body.ownType);
    if (idempotencyKey !== undefined)
      headers.set("idempotency-key", structuredFieldString(idempotencyKey));
    if (bearer !== undefined) setHeader(headers, "authorization", `Bearer ${bearer}`);
    return headers;
  };

  const send = async <T, R extends Refusal, O extends RequestOutcome>(
    sending: Sending & Expected<T, R>,
    ifCarriedOut: O,
  ): Promise<HttpResult<T, R, O>> => {
    const { method, path, query = {} } = sending;
    const asked = { method, address: requestAddress(url, path, query) };
    const body = sending.body === undefined ? undefined : encodedBody(sending.body);
    const sendOnce = async (msLeft: number, bearer: string | undefined): Promise<Verdict<T, R>> => {
      const request = { ...asked, headers: headersOf(sending, body, bearer), body };
      const answer = await exchange(request, { timeoutMs: msLeft, signal });
      return answer.kind === "reply"
        ? meaningOf(answer, request, sending, told)
        : meaningOfNoReply(answer, asked, told);
    };
    const isIdempotent =
      sending.idempotent ??
      (IDEMPOTENT_METHODS.includes(method) || sending.idempotencyKey !== undefined);
    const giveToken = sending.token === false ? undefined : token;
    const answered = await withResends(sendOnce, { giveToken, isIdempotent, timeoutMs, signal });
    return answered.ok ? answered : failureOf(answered, ifCarriedOut);
  };

  return {
    read: async (request) => send({ method: "GET", idempotent: true, ...request }, "not_applied"),
    write: async (request) => send(request, "unknown"),
  };
}

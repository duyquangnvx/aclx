import type { HttpResult, Refusal } from "./failure.ts";
import { baseAddress, type Query, requestAddress } from "./lib/address.ts";
import { exchange } from "./lib/exchange.ts";
import {
  type ErrorReader,
  type Expected,
  meaningOf,
  meaningOfNoReply,
  readProblem,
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

type HttpClientOptions = {
  readonly service: string;
  readonly url: string;
  readonly token?: () => Promise<string>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
  readonly readError?: ErrorReader;
};

type ReadRequest<T, R extends Refusal> = Expected<T, R> & {
  readonly path: readonly string[];
  readonly query?: Query;
  readonly token?: false;
};

/** Sends requests to one service, each of them once; a `read` changes nothing. What nobody expects is thrown: a reply that cannot be read, a client error that the request does not list in `refusals`, and a path that cannot be sent. */
export interface HttpClient {
  readonly read: <T, const R extends Refusal = never>(
    request: ReadRequest<T, R>,
  ) => Promise<HttpResult<T, R>>;
}

function checkTimeout(timeoutMs: number): void {
  if (Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= LONGEST_TIMEOUT_MS) return;
  throw new TypeError(
    `createHttpClient() expected timeoutMs to be a whole number from 1 to ${String(LONGEST_TIMEOUT_MS)}, got ${String(timeoutMs)}`,
  );
}

/** Makes an HTTP client for the Dependencies of an app, as `docs/http.md` of this package shows, and sends nothing yet. `service` is a name as it reads inside a sentence, such as `the Podcast service`, and `timeoutMs` limits one request, from its connection to the last byte of the reply. */
export function createHttpClient(options: HttpClientOptions): HttpClient {
  const { service, token, headers: fixed = {}, timeoutMs, signal } = options;
  const url = baseAddress(options.url);
  checkTimeout(timeoutMs);
  const told = { service, url, timeoutMs, readError: options.readError ?? readProblem };

  const headersWith = async (withToken: boolean): Promise<Headers | null> => {
    const headers = new Headers({ "accept-encoding": "identity" });
    for (const [name, value] of Object.entries(fixed)) setHeader(headers, name, value);
    if (token === undefined || !withToken) return headers;
    try {
      setHeader(headers, "authorization", `Bearer ${await token()}`);
      return headers;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    }
  };

  return {
    read: async ({ path, query = {}, token: withToken = true, ...expected }) => {
      const address = requestAddress(url, path, query);
      const headers = await headersWith(withToken);
      const asked = { method: "GET", address };
      if (headers === null)
        return meaningOfNoReply({ kind: "stopped", connected: false }, asked, told);
      const request = { ...asked, headers };
      const answer = await exchange(request, { timeoutMs, signal });
      return answer.kind === "reply"
        ? meaningOf(answer, request, expected, told)
        : meaningOfNoReply(answer, asked, told);
    },
  };
}

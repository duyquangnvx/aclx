import http, { type ClientRequest, type IncomingMessage } from "node:http";
import https from "node:https";
import { buffer } from "node:stream/consumers";
import { getSystemErrorMap } from "node:util";

import { z } from "zod";

export type HttpRequest = {
  readonly method: string;
  readonly address: URL;
  readonly headers: Headers;
};

export type HttpReply = {
  readonly kind: "reply";
  readonly status: number;
  readonly headers: Headers;
  readonly body: Uint8Array;
};

/** Why there is no reply to read. After `not-sent`, `not-connected` and `not-secure` the service cannot have seen the request, and after `not-secure` a repeat fails in the same way. */
export type NoReply =
  | { readonly kind: "timeout" | "stopped" | "not-sent" }
  | {
      readonly kind: "not-connected" | "not-secure" | "connection-lost";
      readonly code: string;
    }
  | { readonly kind: "not-http"; readonly error: unknown };

export type Limits = { readonly timeoutMs: number; readonly signal: AbortSignal };

const TLS_PROTOCOL_ERROR = "EPROTO";
const NETWORK_ERRORS: ReadonlySet<string> = new Set([
  ...[...getSystemErrorMap().values()]
    .map(([name]) => name)
    .filter((name) => name !== TLS_PROTOCOL_ERROR),
  "ENOTFOUND",
  "ERR_PROXY_TUNNEL",
  "ERR_SOCKET_CONNECTION_TIMEOUT",
]);
const HTTP_PARSER_ERROR = /^HPE_/u;

const codedErrorSchema = z.object({ code: z.string() });

function connectionOf(sent: ClientRequest, secure: boolean): () => boolean {
  let ready = false;
  sent.once("socket", (socket) => {
    if (!socket.connecting) {
      ready = true;
      return;
    }
    socket.once(secure ? "secureConnect" : "connect", () => {
      ready = true;
    });
  });
  return () => ready;
}

function withoutReply(error: unknown, connected: boolean): NoReply {
  const coded = codedErrorSchema.safeParse(error);
  if (!coded.success) throw error;
  const { code } = coded.data;
  if (HTTP_PARSER_ERROR.test(code)) return { kind: "not-http", error };
  if (connected) return { kind: "connection-lost", code };
  return { kind: NETWORK_ERRORS.has(code) ? "not-connected" : "not-secure", code };
}

function headersOf({ rawHeaders }: IncomingMessage): Headers {
  const headers = new Headers();
  for (let at = 0; at + 1 < rawHeaders.length; at += 2) {
    headers.append(rawHeaders[at] ?? "", rawHeaders[at + 1] ?? "");
  }
  return headers;
}

/** Sends one HTTP request exactly once, through `node:http` because `fetch` follows redirects and repeats a request that was answered with 421. Behind a proxy a request gets no socket before the handshake with the service is over, so the error code alone tells an insecure connection from none. */
export async function exchange(
  { method, address, headers }: HttpRequest,
  { timeoutMs, signal }: Limits,
): Promise<HttpReply | NoReply> {
  if (signal.aborted) return { kind: "not-sent" };
  const timeout = new AbortController();
  const secure = address.protocol === "https:";
  const sent = (secure ? https : http).request(address, {
    method,
    headers: Object.fromEntries(headers),
    signal: AbortSignal.any([signal, timeout.signal]),
  });
  const connected = connectionOf(sent, secure);
  const timer = setTimeout(() => {
    timeout.abort();
  }, timeoutMs);
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      sent.on("response", resolve).on("error", reject);
      sent.end();
    });
    const { statusCode: status = 0 } = response;
    return { kind: "reply", status, headers: headersOf(response), body: await buffer(response) };
  } catch (error) {
    if (timeout.signal.aborted) return { kind: "timeout" };
    if (signal.aborted) return { kind: "stopped" };
    if (error instanceof TypeError) throw error;
    return withoutReply(error, connected());
  } finally {
    clearTimeout(timer);
  }
}

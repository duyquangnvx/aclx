import { subscribe, unsubscribe } from "node:diagnostics_channel";
import http, { type ClientRequest, type IncomingMessage } from "node:http";
import https from "node:https";
import { isIPv6, Socket } from "node:net";
import { buffer } from "node:stream/consumers";
import { TLSSocket } from "node:tls";
import { getSystemErrorMap } from "node:util";

import { z } from "zod";

import type { Content } from "./body.ts";
import { startUpload } from "./upload.ts";

export type HttpRequest = {
  readonly method: string;
  readonly address: URL;
  readonly headers: Headers;
  readonly body?: Content | undefined;
};

/** What the service answered. The `body` is why there is none when only the status and the headers arrived. */
export type HttpReply = {
  readonly kind: "reply";
  readonly status: number;
  readonly headers: Headers;
  readonly body: Uint8Array | NoReply;
};

/** Why there is no reply to read. The service has not handled the request when `reached` is false, and after `not-connected` and `refused-by-proxy`. After `not-secure` a repeat fails in the same way. */
export type NoReply =
  | { readonly kind: "timeout" | "stopped"; readonly reached: boolean }
  | { readonly kind: "not-connected"; readonly reason: string }
  | { readonly kind: "refused-by-proxy"; readonly status: number }
  | { readonly kind: "not-secure"; readonly reason: string; readonly reached: boolean }
  | { readonly kind: "connection-lost"; readonly reason: string }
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
const NO_CLIENT_CERTIFICATE = "ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED";
const TLS_ERROR = /^(?:EPROTO$|ERR_SSL_)/u;

const peerSchema = z.object({ address: z.string(), port: z.number() });

const nodeErrorSchema = z.object({
  code: z.string(),
  hostname: z.string().optional(),
  statusCode: z.number().optional().catch(undefined),
});

class NoFinalReply extends Error {}

const SOCKET_CHANNEL = "net.client.socket";
const openedSchema = z.object({ socket: z.instanceof(Socket) });

type Sent = { readonly request: ClientRequest; readonly opened: readonly Socket[] };

function sending(start: () => ClientRequest): Sent {
  const opened: Socket[] = [];
  const note = (message: unknown): void => {
    opened.push(openedSchema.parse(message).socket);
  };
  subscribe(SOCKET_CHANNEL, note);
  try {
    return { request: start(), opened };
  } finally {
    unsubscribe(SOCKET_CHANNEL, note);
  }
}

function connectionOf(request: ClientRequest): () => boolean {
  let ready = false;
  request.once("socket", (socket) => {
    if (!socket.connecting) {
      ready = true;
      return;
    }
    socket.once(socket instanceof TLSSocket ? "secureConnect" : "connect", () => {
      ready = true;
    });
  });
  return () => ready;
}

function peerOf(error: unknown, hostname: string | undefined): string {
  const peer = peerSchema.safeParse(error instanceof AggregateError ? error.errors[0] : error);
  if (!peer.success) return hostname === undefined ? "" : ` for ${hostname}`;
  const { address, port } = peer.data;
  return ` at ${isIPv6(address) ? `[${address}]` : address}:${String(port)}`;
}

function withoutReply(error: unknown, connected: boolean): NoReply {
  if (error instanceof NoFinalReply) return { kind: "not-http", error };
  const known = nodeErrorSchema.safeParse(error);
  if (!known.success) throw error;
  const { code, hostname, statusCode: status = 0 } = known.data;
  if (HTTP_PARSER_ERROR.test(code)) return { kind: "not-http", error };
  if (code === NO_CLIENT_CERTIFICATE) return { kind: "not-secure", reason: code, reached: false };
  if (TLS_ERROR.test(code)) return { kind: "not-secure", reason: code, reached: connected };
  if (connected) return { kind: "connection-lost", reason: code };
  if (status >= 400 && status < 500) return { kind: "refused-by-proxy", status };
  return NETWORK_ERRORS.has(code)
    ? { kind: "not-connected", reason: `${code}${peerOf(error, hostname)}` }
    : { kind: "not-secure", reason: code, reached: connected };
}

function headersOf({ rawHeaders }: IncomingMessage): Headers {
  const headers = new Headers();
  for (let at = 0; at + 1 < rawHeaders.length; at += 2) {
    headers.append(rawHeaders[at] ?? "", rawHeaders[at + 1] ?? "");
  }
  return headers;
}

function lengthOf(body: Content | undefined): Readonly<Record<string, string>> {
  return body === undefined ? {} : { "content-length": String(body.size) };
}

async function responseTo(request: ClientRequest): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    request
      .on("response", resolve)
      .on("error", reject)
      .on("close", () => {
        reject(
          new NoFinalReply(
            "Expected a final reply, but the exchange ended without one, as after a status 101",
          ),
        );
      });
  });
}

function keepOpenUntilSent(request: ClientRequest): void {
  if (request.shouldKeepAlive || request.writableFinished) return;
  request.shouldKeepAlive = true;
  request.prependOnceListener("finish", () => {
    request.shouldKeepAlive = false;
  });
}

/** Sends one HTTP request exactly once, through `node:http` because `fetch` follows redirects and repeats a request that was answered with 421. Behind a proxy a request gets no socket before the handshake with the service is over, so its error code alone tells an insecure connection from none, and the sockets it opened have to be destroyed to end it. Node closes a connection at the end of a reply that is not to be kept, so `shouldKeepAlive` holds it open for the rest of a body, and gives up one whose service refused a body that it may not have read. A body that cannot be read is thrown, and the service has not got the whole request then. */
export async function exchange(
  { method, address, headers, body }: HttpRequest,
  { timeoutMs, signal }: Limits,
): Promise<HttpReply | NoReply> {
  if (signal.aborted) return { kind: "stopped", reached: false };
  const timeout = new AbortController();
  const ending = AbortSignal.any([signal, timeout.signal]);
  const { request, opened } = sending(() =>
    (address.protocol === "https:" ? https : http).request(address, {
      method,
      headers: { ...Object.fromEntries(headers), ...lengthOf(body) },
      signal: ending,
    }),
  );
  const connected = connectionOf(request);
  const end = (): void => {
    for (const socket of opened) socket.destroy(new Error("The request was ended"));
  };
  ending.addEventListener("abort", end);
  const timer = setTimeout(() => {
    timeout.abort();
  }, timeoutMs);
  const noReply = (error: unknown): NoReply => {
    if (timeout.signal.aborted) return { kind: "timeout", reached: connected() };
    if (signal.aborted) return { kind: "stopped", reached: connected() };
    return withoutReply(error, connected());
  };
  const uploading = startUpload(request, body);
  const answered = async (): Promise<HttpReply | NoReply> => {
    try {
      const response = await responseTo(request);
      const { statusCode: status = 0 } = response;
      const isSuccess = status < 300;
      if (isSuccess) {
        keepOpenUntilSent(request);
      } else {
        uploading.stop();
        if (body !== undefined) request.shouldKeepAlive = false;
      }
      const replied = await buffer(response).catch(noReply);
      if (isSuccess) await uploading.over;
      const isCutOff = isSuccess && ending.aborted && !request.writableFinished;
      const received = isCutOff ? noReply(new Error("The upload was cut off")) : replied;
      return { kind: "reply", status, headers: headersOf(response), body: received };
    } catch (error) {
      return noReply(error);
    }
  };
  try {
    const answer = await answered();
    uploading.throwIfUnreadable();
    return answer;
  } finally {
    clearTimeout(timer);
    ending.removeEventListener("abort", end);
    if (!request.writableFinished || !request.shouldKeepAlive) request.destroy();
  }
}

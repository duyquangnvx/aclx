import http, {
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import https from "node:https";
import { pipeline } from "node:stream";
import { buffer } from "node:stream/consumers";

import { z } from "zod";

export interface HttpRequest {
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array | Blob;
}

export interface HttpReply {
  readonly kind: "reply";
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: Uint8Array;
}

/**
 * Why there is no reply to read. After `not-sent`, `not-connected` and `not-secure` the service cannot have seen the
 * request, and after `not-secure` a repeat fails in the same way.
 */
export type NoReply =
  | { readonly kind: "timeout" | "stopped" | "not-sent" }
  | {
      readonly kind: "not-connected" | "not-secure" | "connection-lost";
      readonly reason: string;
    }
  | { readonly kind: "not-http"; readonly error: unknown };

type Phase = "connecting" | "securing" | "ready";

const CONNECTION_LOSSES: ReadonlySet<string> = new Set([
  "ECONNABORTED",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
]);
const HTTP_PARSER_ERROR = /^HPE_/u;

const codedErrorSchema = z.object({ code: z.string() });

function phaseOf(sent: ClientRequest, secure: boolean): () => Phase {
  let phase: Phase = "connecting";
  sent.once("socket", (socket) => {
    if (!socket.connecting) {
      phase = "ready";
      return;
    }
    socket.once("connect", () => {
      phase = secure ? "securing" : "ready";
    });
    socket.once("secureConnect", () => {
      phase = "ready";
    });
  });
  return () => phase;
}

function withoutReply(error: unknown, phase: Phase): NoReply {
  const coded = codedErrorSchema.safeParse(error);
  if (!coded.success) throw error;
  const { code: reason } = coded.data;
  if (HTTP_PARSER_ERROR.test(reason)) return { kind: "not-http", error };
  if (phase === "ready") return { kind: "connection-lost", reason };
  const incompatible = phase === "securing" && !CONNECTION_LOSSES.has(reason);
  return { kind: incompatible ? "not-secure" : "not-connected", reason };
}

class UnreadableBody extends Error {}

async function* chunksOf(body: Blob): AsyncGenerator<Uint8Array> {
  try {
    yield* body.stream();
  } catch (cause) {
    throw new UnreadableBody("Cannot read a part of the request while sending it", { cause });
  }
}

/**
 * Sends one HTTP request exactly once, through `node:http` because `fetch` follows redirects and repeats a request that
 * was answered with 421. A Blob is read while it is sent, and one that cannot be read to its end throws.
 */
export async function exchange(
  url: URL,
  { method, headers, body }: HttpRequest,
  { timeoutMs, signal }: { readonly timeoutMs: number; readonly signal: AbortSignal },
): Promise<HttpReply | NoReply> {
  if (signal.aborted) return { kind: "not-sent" };
  const timeout = new AbortController();
  const secure = url.protocol === "https:";
  const { request } = secure ? https : http;
  const length = body instanceof Blob ? { "content-length": String(body.size) } : {};
  const options = {
    method,
    headers: { ...headers, ...length },
    signal: AbortSignal.any([signal, timeout.signal]),
  };
  const sent = request(url, options);
  const phase = phaseOf(sent, secure);
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      sent.on("response", resolve).on("error", reject);
      if (body instanceof Blob) {
        pipeline(chunksOf(body), sent, (error) => {
          if (error) reject(error);
        });
      } else sent.end(body);
    });
    const { statusCode: status = 0, headers: replied } = response;
    return { kind: "reply", status, headers: replied, body: await buffer(response) };
  } catch (error) {
    if (timeout.signal.aborted) return { kind: "timeout" };
    if (signal.aborted) return { kind: "stopped" };
    if (error instanceof TypeError || error instanceof UnreadableBody) throw error;
    return withoutReply(error, phase());
  } finally {
    clearTimeout(timer);
  }
}

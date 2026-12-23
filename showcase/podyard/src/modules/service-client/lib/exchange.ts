import http, { type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import https from "node:https";
import { buffer } from "node:stream/consumers";

import { z } from "zod";

export interface HttpRequest {
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}

export interface HttpReply {
  readonly kind: "reply";
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: Uint8Array;
}

/** No reply came. `sent` is false only when no connection was made, so that the service cannot have seen the request. */
export interface NoReply {
  readonly kind: "no-reply";
  readonly cause: "timeout" | "network";
  readonly sent: boolean;
}

const connectErrorSchema = z.object({ syscall: z.enum(["connect", "getaddrinfo"]) });

function neverConnected(error: unknown): boolean {
  const attempts: readonly unknown[] = error instanceof AggregateError ? error.errors : [error];
  return attempts.every((attempt) => connectErrorSchema.safeParse(attempt).success);
}

/**
 * Sends one HTTP request, exactly once: a redirect comes back as the reply. It uses `node:http` because `fetch`
 * follows redirects and sends a request that was answered with 421 again.
 */
export async function exchange(
  url: URL,
  { method, headers, body }: HttpRequest,
  timeoutMs: number,
): Promise<HttpReply | NoReply> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  const { request } = url.protocol === "https:" ? https : http;
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      request(url, { method, headers, signal: timeout.signal }, resolve)
        .on("error", reject)
        .end(body);
    });
    const { statusCode: status = 0, headers: replied } = response;
    return { kind: "reply", status, headers: replied, body: await buffer(response) };
  } catch (error) {
    if (timeout.signal.aborted) return { kind: "no-reply", cause: "timeout", sent: true };
    if (error instanceof TypeError) throw error;
    return { kind: "no-reply", cause: "network", sent: !neverConnected(error) };
  } finally {
    clearTimeout(timer);
  }
}

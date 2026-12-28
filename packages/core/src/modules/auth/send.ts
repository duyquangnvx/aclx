import { subscribe, unsubscribe } from "node:diagnostics_channel";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { Socket } from "node:net";

import { z } from "zod";

export type Sent = {
  readonly method?: "GET" | "POST";
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
};

const SOCKET_CHANNEL = "net.client.socket";
const openedSchema = z.object({ socket: z.instanceof(Socket) });

function openedDuring(start: () => void): readonly Socket[] {
  const opened: Socket[] = [];
  const note = (message: unknown): void => {
    opened.push(openedSchema.parse(message).socket);
  };
  subscribe(SOCKET_CHANNEL, note);
  try {
    start();
  } finally {
    unsubscribe(SOCKET_CHANNEL, note);
  }
  return opened;
}

/** Sends one HTTP request and gives the response with its body unread, or rejects with why there is none. It goes through `node:http`, because `fetch` can throw an error of the connection where no caller catches it (https://github.com/nodejs/undici/issues/5544), and it destroys the sockets that Node leaves open when `signal` is aborted while a proxy opens a tunnel. */
export async function send(
  address: string,
  { method = "GET", headers, body }: Sent,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  signal.throwIfAborted();
  const { request } = new URL(address).protocol === "https:" ? https : http;
  const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();
  const opened = openedDuring(() => {
    request(address, { method, headers: { "accept-encoding": "identity", ...headers }, signal })
      .on("response", resolve)
      .on("error", reject)
      .on("close", () => {
        reject(
          new Error(`Expected a response from ${address}, but the exchange ended without one`),
        );
      })
      .end(body);
  });
  const end = (): void => {
    for (const socket of opened) socket.destroy(new Error("The request was ended"));
  };
  signal.addEventListener("abort", end);
  try {
    return await promise;
  } finally {
    signal.removeEventListener("abort", end);
  }
}

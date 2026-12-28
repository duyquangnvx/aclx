import type { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { createServer as createTlsServer } from "node:tls";

import { listen } from "../../../tests/loopback.ts";

const LOOPBACK = "127.0.0.1";
const TLS = join(import.meta.dirname, "tls");
const HTTPS_PORT = "443";

export const CERTIFICATE: string = join(TLS, "certificate.pem");
export const IDENTITY: { readonly key: Buffer; readonly cert: Buffer } = {
  key: readFileSync(join(TLS, "key.pem")),
  cert: readFileSync(CERTIFICATE),
};
export const THROUGH_THE_PROXY = "through the proxy";

function tie(one: Duplex, other: Duplex): void {
  one.on("error", () => other.destroy());
  other.on("error", () => one.destroy());
  one.pipe(other).pipe(one);
}

/** Starts a server that gives every request the same reply, and returns its port. */
export async function startService(reply: string): Promise<number> {
  return (await listen(createServer((_request, response) => response.end(reply)))).port;
}

/** A proxy whose `asked` lists the host of each request that reached it. It hands every tunnel to the server on `port`, or answers with the status in `refusal`, and for port 443 it ends TLS itself, as `sign-in.example` or `service.example`. */
export type Proxy = { readonly url: string; readonly asked: readonly string[] };

export async function startProxy(port?: number, refusal?: number): Promise<Proxy> {
  const upstream = port ?? (await startService(THROUGH_THE_PROXY));
  const asked: string[] = [];
  const handOver = (socket: Duplex): void => {
    tie(socket, connect(upstream, LOOPBACK));
  };
  const secure = createTlsServer(IDENTITY, handOver);
  const proxy = createServer((request, response) => {
    asked.push(new URL(request.url ?? "").host);
    response.end(THROUGH_THE_PROXY);
  });
  proxy.on("connect", ({ url = "" }, socket) => {
    const { hostname, port: asksFor } = new URL(`tunnel://${url}`);
    asked.push(hostname);
    if (refusal !== undefined) {
      socket.end(`HTTP/1.1 ${String(refusal)} No\r\n\r\n`);
      return;
    }
    socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
    if (asksFor === HTTPS_PORT) secure.emit("connection", socket);
    else handOver(socket);
  });
  return { url: `http://${(await listen(proxy)).address}`, asked };
}

export const NO_PROXY_VARIABLES = {
  HTTP_PROXY: "",
  HTTPS_PROXY: "",
  NO_PROXY: "",
  NODE_USE_ENV_PROXY: "",
};

type Silence = { readonly proxy: string; readonly scheme: string; readonly answer: string };

export const SILENT: readonly Silence[] = [
  { proxy: "that never answers", scheme: "http", answer: "" },
  { proxy: "whose tunnel is silent", scheme: "http", answer: "HTTP/1.1 200 OK\r\n\r\n" },
  { proxy: "that never answers in TLS", scheme: "https", answer: "" },
];

export async function startSilentProxy({ scheme, answer }: Silence): Promise<string> {
  const server = createTcpServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.once("data", () => socket.write(answer));
  });
  return `${scheme}://${(await listen(server)).address}`;
}

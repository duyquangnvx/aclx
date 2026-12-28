import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { createServer as createTlsServer } from "node:tls";

import { onTestFinished } from "vitest";

const LOOPBACK = "127.0.0.1";
const TLS = join(import.meta.dirname, "tls");
const HTTPS_PORT = "443";

export const CERTIFICATE: string = join(TLS, "certificate.pem");
export const THROUGH_THE_PROXY = "through the proxy";

async function listen(server: Server, host: string): Promise<number> {
  server.listen(0, host);
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port");
  return address.port;
}

function tie(one: Duplex, other: Duplex): void {
  one.on("error", () => other.destroy());
  other.on("error", () => one.destroy());
  one.pipe(other).pipe(one);
}

/** A server on a port of `host`, which gives every request the same reply. */
export async function startService(reply: string, host: string = LOOPBACK): Promise<number> {
  return listen(
    createServer((_request, response) => response.end(reply)),
    host,
  );
}

/** A proxy whose `asked` lists the host of each request that reached it. It hands every tunnel to the server on `port`, and for port 443 it ends TLS itself, as `sign-in.example` or `service.example`. */
export type Proxy = { readonly url: string; readonly asked: readonly string[] };

export async function startProxy(port?: number): Promise<Proxy> {
  const upstream = port ?? (await startService(THROUGH_THE_PROXY));
  const asked: string[] = [];
  const handOver = (socket: Duplex): void => {
    tie(socket, connect(upstream, LOOPBACK));
  };
  const secure = createTlsServer(
    { key: readFileSync(join(TLS, "key.pem")), cert: readFileSync(CERTIFICATE) },
    handOver,
  );
  const proxy = createServer((request, response) => {
    asked.push(new URL(request.url ?? "").host);
    response.end(THROUGH_THE_PROXY);
  });
  proxy.on("connect", ({ url = "" }, socket) => {
    const { hostname, port: asksFor } = new URL(`tunnel://${url}`);
    asked.push(hostname);
    socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
    if (asksFor === HTTPS_PORT) secure.emit("connection", socket);
    else handOver(socket);
  });
  return { url: `http://${LOOPBACK}:${await listen(proxy, LOOPBACK)}`, asked };
}

import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, request, type ServerResponse } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { join } from "node:path";
import type { Duplex } from "node:stream";

const LOOPBACK = "127.0.0.1";
const SERVICE_HOST = "podcasts.internal";
const TLS = join(import.meta.dirname, "tls");
const REFUSED = 403;
const REFUSAL = "This proxy does not pass requests on to that address.\n";

/**
 * An HTTP proxy on a local `port` that opens a tunnel to `url`, which leads to one service, and refuses every other
 * address. A program has to trust `certificate`, in the PEM format, to reach that `url`.
 */
export interface Gateway {
  readonly url: string;
  readonly certificate: string;
  readonly port: number;
  readonly stop: () => Promise<void>;
}

function passOnTo(service: URL) {
  return (incoming: IncomingMessage, response: ServerResponse): void => {
    const outgoing = request({
      host: service.hostname,
      port: service.port,
      agent: false,
      method: incoming.method,
      path: incoming.url,
      headers: incoming.headers,
    });
    outgoing.once("response", (reply) => {
      response.writeHead(reply.statusCode ?? 0, reply.headers);
      reply.once("error", () => incoming.socket.destroy());
      reply.pipe(response);
    });
    outgoing.once("error", () => incoming.socket.destroy());
    response.once("close", () => outgoing.destroy());
    incoming.pipe(outgoing);
  };
}

/**
 * Starts the proxy. `url` has a name that is no loopback address, because programs reach those without a proxy, and
 * https, because `@aclx/core` sends no token to such a name without it.
 */
export async function startGateway(serviceUrl: string): Promise<Gateway> {
  const [certificate, key] = await Promise.all([
    readFile(join(TLS, "certificate.pem"), "utf8"),
    readFile(join(TLS, "key.pem"), "utf8"),
  ]);
  const tunnels = new Set<Duplex>();
  const atService = createSecureServer({ cert: certificate, key }, passOnTo(new URL(serviceUrl)));

  const proxy = createServer((_, response) => {
    response.writeHead(REFUSED).end(REFUSAL);
  });
  proxy.on("connect", ({ url }: IncomingMessage, client: Duplex) => {
    client.once("error", () => client.destroy());
    if (url !== `${SERVICE_HOST}:443`) {
      client.end(`HTTP/1.1 ${String(REFUSED)} Forbidden\r\nConnection: close\r\n\r\n`);
      return;
    }
    tunnels.add(client);
    client.once("close", () => tunnels.delete(client));
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    atService.emit("connection", client);
  });
  proxy.listen(0, LOOPBACK);
  await once(proxy, "listening");
  const address = proxy.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected the proxy to listen on a TCP port");
  }
  return {
    url: `https://${SERVICE_HOST}`,
    certificate,
    port: address.port,
    stop: async () => {
      const closed = once(proxy, "close");
      proxy.close();
      proxy.closeAllConnections();
      for (const tunnel of tunnels) tunnel.destroy();
      await closed;
    },
  };
}

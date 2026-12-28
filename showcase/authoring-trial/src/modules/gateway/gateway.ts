import { once } from "node:events";
import { createServer, type IncomingMessage, request, type ServerResponse } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";

const LOOPBACK = "127.0.0.1";
const SERVICE_HOST = "podcasts.internal";
const SERVICE_URL = `http://${SERVICE_HOST}`;
const SERVICE_AUTHORITY = `${SERVICE_HOST}:80`;
const REFUSED = 403;
const REFUSAL = "This proxy does not pass requests on to that address.\n";

/** An HTTP proxy on a local `port` that passes requests for `url` on to one service, and refuses every other address. */
export interface Gateway {
  readonly url: string;
  readonly port: number;
  readonly stop: () => Promise<void>;
}

function pathAtService(target: string): string | null {
  const url = URL.parse(target);
  return url?.origin === SERVICE_URL ? `${url.pathname}${url.search}` : null;
}

/** Starts the proxy. `url` has a name that is no loopback address, because programs reach those without a proxy. */
export async function startGateway(serviceUrl: string): Promise<Gateway> {
  const service = new URL(serviceUrl);
  const open = new Set<Duplex>();

  const passOn = (incoming: IncomingMessage, response: ServerResponse): void => {
    const path = pathAtService(incoming.url ?? "");
    if (path === null) {
      response.writeHead(REFUSED).end(REFUSAL);
      return;
    }
    const outgoing = request({
      host: service.hostname,
      port: service.port,
      agent: false,
      method: incoming.method,
      path,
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

  const openTunnel = (incoming: IncomingMessage, client: Duplex, head: Buffer): void => {
    if (incoming.url !== SERVICE_AUTHORITY) {
      client.on("error", () => client.destroy());
      client.end(`HTTP/1.1 ${String(REFUSED)} Forbidden\r\nConnection: close\r\n\r\n`);
      return;
    }
    const upstream = connect(Number(service.port), service.hostname, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client).pipe(upstream);
    });
    for (const [end, otherEnd] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      open.add(end);
      end.once("error", () => otherEnd.destroy());
      end.once("close", () => open.delete(end));
    }
  };

  const server = createServer(passOn);
  server.on("connect", openTunnel);
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected the proxy to listen on a TCP port");
  }
  return {
    url: SERVICE_URL,
    port: address.port,
    stop: async () => {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      for (const end of open) end.destroy();
      await closed;
    },
  };
}

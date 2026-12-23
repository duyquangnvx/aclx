import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { Server, Socket } from "node:net";

import { onTestFinished } from "vitest";

/** Starts a server on a free local port until the test ends, and returns its host and port. */
export async function listenLocally(server: Server): Promise<string> {
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  onTestFinished(async () => {
    server.close();
    for (const socket of sockets) socket.destroy();
    await once(server, "close");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected the server to listen on a TCP port");
  }
  return `127.0.0.1:${address.port}`;
}

/** Starts a server in the place of the Podcast service, for a reply that the service itself never gives, and returns its URL. */
export async function startStandIn(answer: RequestListener): Promise<string> {
  return `http://${await listenLocally(createServer(answer))}`;
}

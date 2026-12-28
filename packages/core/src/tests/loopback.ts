import { once } from "node:events";
import type { Server, Socket } from "node:net";

import { onTestFinished } from "vitest";

const LOOPBACK = "127.0.0.1";
const ANY_PORT = 0;

type Listening = {
  readonly port: number;
  readonly address: string;
  readonly stop: () => Promise<void>;
};

/** Lets a server listen on a loopback address until the test ends or `stop` is called, on a free port unless one is given. `address` is its host and port, and a concurrent test passes `onTestFinished` of its own context. */
export async function listen(
  server: Server,
  { port = ANY_PORT, onFinished = onTestFinished } = {},
): Promise<Listening> {
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.listen(port, LOOPBACK);
  await once(server, "listening");
  const stop = async (): Promise<void> => {
    if (!server.listening) return;
    server.close();
    for (const socket of sockets) socket.destroy();
    await once(server, "close");
  };
  onFinished(stop);
  const bound = server.address();
  if (bound === null || typeof bound === "string") throw new Error("Expected a TCP port");
  return { port: bound.port, address: `${LOOPBACK}:${String(bound.port)}`, stop };
}

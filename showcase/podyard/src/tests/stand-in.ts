import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";

import { onTestFinished } from "vitest";

/** Starts a server in the place of the Podcast service, for a reply that the service itself never gives, and returns its URL. */
export async function startStandIn(answer: RequestListener): Promise<string> {
  const server = createServer(answer);
  onTestFinished(async () => {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected the server to listen on a TCP port");
  }
  return `http://127.0.0.1:${address.port}`;
}

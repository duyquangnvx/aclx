import http from "node:http";
import type { Duplex } from "node:stream";

import { onTestFinished } from "vitest";

/** Sends the requests of this process over what `open` gives, until the test ends or the function that it returns is called. */
export function connectWith(open: () => Duplex): () => void {
  const usual = http.globalAgent;
  const agent = new http.Agent({ keepAlive: true });
  agent.createConnection = open;
  http.globalAgent = agent;
  const restore = (): void => {
    http.globalAgent = usual;
  };
  onTestFinished(restore);
  return restore;
}

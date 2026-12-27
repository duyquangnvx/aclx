import { once } from "node:events";
import { createServer } from "node:http";
import process from "node:process";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

const REQUESTS = 10;
const KEEP_ALIVE_MS = 1000;

async function fetchOften(): Promise<void> {
  const server = createServer((_request, response) => response.end("a pod"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = z.object({ port: z.number() }).parse(server.address());
  for (let sent = 0; sent < REQUESTS; sent++) {
    const response = await fetch(`http://127.0.0.1:${address.port}/`);
    await response.text();
  }
}

function leaveAnError(): void {
  void Promise.reject(new Error("left behind after the last request"));
}

const HANDLERS = {
  "at-once": async () => {
    await fetchOften();
    leaveAnError();
  },
  "when-stopped": async (signal: AbortSignal) => {
    const alive = setInterval(() => {}, KEEP_ALIVE_MS);
    await once(signal, "abort");
    clearInterval(alive);
    await fetchOften();
    leaveAnError();
    signal.throwIfAborted();
  },
  "after-the-answer": async () => {
    setImmediate(() => void fetchOften().then(leaveAnError));
  },
} satisfies Record<string, (signal: AbortSignal) => Promise<void>>;

export const input = { when: z.enum(["at-once", "when-stopped", "after-the-answer"]) };

export default defineCommand({
  input,
  description: "Send requests with fetch, and leave an error that nobody handles right after them",
  output: z.null(),
  execution: { effect: "read" },
  cli: { positional: ["when"] },
  run: async ({ input: { when }, signal }) => {
    process.stdout.write("started\n");
    await HANDLERS[when](signal);
    return null;
  },
});

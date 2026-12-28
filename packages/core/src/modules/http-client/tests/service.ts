import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { Server, Socket } from "node:net";

import { onTestFinished } from "vitest";
import { z } from "zod";

import { createHttpClient, type HttpClient, HTTP_ERRORS } from "../../../http.ts";
import { type Cli, defineCli } from "../../../index.ts";
import { type RunOptions, type RunResult, testCli } from "../../../testing.ts";
import type { LoadedCommand } from "../../definition/define.ts";

const LOOPBACK = "127.0.0.1";
const TIMEOUT_MS = 10_000;

/** Lets a server listen on a free loopback port until the test ends, and returns its host and port. */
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
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port");
  return `${LOOPBACK}:${String(address.port)}`;
}

type Received = {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
};

/** A service on a loopback port, with every request that reached it. */
export type Service = { readonly url: string; readonly received: readonly Received[] };

export async function startService(answer: RequestListener): Promise<Service> {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    const { method = "", url: path = "", headers } = request;
    received.push({ method, path, headers });
    answer(request, response);
  });
  return { url: `http://${await listenLocally(server)}`, received };
}

export async function startAnswering(
  status: number,
  body: string | Uint8Array = "",
  headers: Readonly<Record<string, string>> = {},
): Promise<Service> {
  return startService((_request, response) => {
    response.writeHead(status, headers).end(body);
  });
}

type ClientOptions = Partial<Parameters<typeof createHttpClient>[0]>;

type Setup = RunOptions & {
  readonly client?: ClientOptions;
  readonly argv?: readonly string[];
};

const depsSchema = z.object({
  service: z.custom<HttpClient>((value) => typeof value === "object" && value !== null),
});

/** Runs a command that reads through a client of the service at `url`, and returns what its caller sees. */
export async function runRead(
  url: string,
  handler: (service: HttpClient) => unknown,
  { client = {}, argv = [], ...options }: Setup = {},
): Promise<RunResult> {
  const read: LoadedCommand = {
    description: "Read",
    output: z.json(),
    execution: { effect: "read" },
    errors: [...HTTP_ERRORS, "NOT_FOUND", "CONFLICT"],
    run: async ({ deps }) => handler(depsSchema.parse(deps).service),
  };
  const cli: Cli = {
    ...defineCli({ name: "pod-yard", commands: {} }),
    commands: { read: async () => ({ input: read.input, default: read }) },
    deps: {
      load: async () => ({
        default: ({ signal }) => ({
          service: createHttpClient({
            service: "the Podcast service",
            url,
            timeoutMs: TIMEOUT_MS,
            signal,
            ...client,
          }),
        }),
      }),
    },
  };
  const runner = testCli(cli);
  onTestFinished(() => runner[Symbol.asyncDispose]());
  return runner.run(["read", ...argv], options);
}

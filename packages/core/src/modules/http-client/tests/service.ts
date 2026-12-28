import type { Buffer } from "node:buffer";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener, setGlobalProxyFromEnv } from "node:http";
import { connect, createServer as createTcpServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import {
  createServer as createTlsServer,
  getCACertificates,
  setDefaultCACertificates,
} from "node:tls";

import { onTestFinished, vi } from "vitest";
import { z } from "zod";

import { createHttpClient, type HttpClient, HTTP_ERRORS } from "../../../http.ts";
import { type Cli, defineCli } from "../../../index.ts";
import { type RunOptions, type RunResult, testCli } from "../../../testing.ts";
import type { LoadedCommand } from "../../definition/define.ts";

const LOOPBACK = "127.0.0.1";
const TIMEOUT_MS = 60_000;
const TLS = join(import.meta.dirname, "tls");
const IDENTITY = {
  key: readFileSync(join(TLS, "key.pem")),
  cert: readFileSync(join(TLS, "certificate.pem")),
};

export const SECURE_URL = "https://service.example";

async function listenLocally(server: Server): Promise<string> {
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

/** A server on a loopback port that speaks for itself, and returns its host and port. */
export async function startTcp(answer: (socket: Socket) => void): Promise<string> {
  return listenLocally(
    createTcpServer((socket) => {
      socket.on("error", () => socket.destroy());
      answer(socket);
    }),
  );
}

/** Sends every request to an `https:` address through a proxy that answers CONNECT with `tunnel`, until the test ends. */
export async function useProxy(tunnel: (socket: Socket) => void): Promise<void> {
  const proxy = createServer().on("connect", (_request, socket: Socket) => {
    socket.on("error", () => socket.destroy());
    tunnel(socket);
  });
  const restore = setGlobalProxyFromEnv({ HTTPS_PROXY: `http://${await listenLocally(proxy)}` });
  onTestFinished(restore);
}

/** Starts a service at `SECURE_URL`, behind a tunnel, and returns the list of what it reads. */
export async function useSecureService(
  requestCert: boolean,
  answer: (tunnel: Socket) => void = () => undefined,
): Promise<readonly string[]> {
  const read: string[] = [];
  const tunnels: Socket[] = [];
  const server = createTlsServer({ ...IDENTITY, requestCert }, (socket) => {
    socket.on("error", () => socket.destroy());
    socket.on("data", (bytes: Buffer) => {
      read.push(bytes.toString());
      for (const tunnel of tunnels) answer(tunnel);
    });
  });
  const [host = "", port = ""] = (await listenLocally(server)).split(":");
  await useProxy((socket) => {
    tunnels.push(socket);
    const upstream = connect(Number(port), host, () => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on("error", () => socket.end());
  });
  return read;
}

/** Lets every client trust the service that `useSecureService` starts, until the test ends. */
export function trustTheSecureService(): void {
  const usual = getCACertificates("default");
  onTestFinished(() => {
    setDefaultCACertificates(usual);
  });
  setDefaultCACertificates([...usual, IDENTITY.cert.toString()]);
}

type Received = {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
};

/** A service on a loopback port, with every whole request that reached it. */
export type Service = { readonly url: string; readonly received: readonly Received[] };

/** Starts a server on a loopback port that gets each request before its body, and returns its address. */
export async function startServer(answer: RequestListener): Promise<string> {
  return `http://${await listenLocally(createServer(answer))}`;
}

const ignoreCutOff = (): void => undefined;

export async function startService(answer: RequestListener): Promise<Service> {
  const received: Received[] = [];
  const url = await startServer((request, response) => {
    const { method = "", url: path = "", headers } = request;
    void text(request).then((body) => {
      received.push({ method, path, headers, body });
      answer(request, response);
    }, ignoreCutOff);
  });
  return { url, received };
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

/** Stops the clock that the client and the framework wait by, until the test ends or moves it. */
export function holdTheClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  onTestFinished(() => void vi.useRealTimers());
}

const TICK_MS = 2;

/** Makes that clock run `times` as fast, until the test ends. */
export function hurryTheClock(times = 25): void {
  holdTheClock();
  const ticking = setInterval(() => vi.advanceTimersByTime(times * TICK_MS), TICK_MS);
  onTestFinished(() => {
    clearInterval(ticking);
  });
}

export type Interrupt = Parameters<NonNullable<RunOptions["interrupts"]>>[0];

type ClientOptions = Partial<Parameters<typeof createHttpClient>[0]>;

type Setup = RunOptions & {
  readonly client?: ClientOptions;
  readonly argv?: readonly string[];
};

const depsSchema = z.object({
  service: z.custom<HttpClient>((value) => typeof value === "object" && value !== null),
});

type Handler = (service: HttpClient) => unknown;

type Execution = LoadedCommand["execution"];

async function runAs(
  execution: Execution,
  url: string,
  handler: Handler,
  { client = {}, argv = [], ...options }: Setup = {},
): Promise<RunResult> {
  const command: LoadedCommand = {
    description: "Send a request",
    output: z.json(),
    execution,
    errors: [...HTTP_ERRORS, "NOT_FOUND", "CONFLICT"],
    run: async ({ deps }) => handler(depsSchema.parse(deps).service),
  };
  const status: LoadedCommand = { ...command, execution: { effect: "read" } };
  const cli: Cli = {
    ...defineCli({ name: "pod-yard", commands: {} }),
    commands: {
      send: async () => ({ input: command.input, default: command }),
      status: async () => ({ input: status.input, default: status }),
    },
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
  return runner.run(["send", ...argv], options);
}

/** Runs a command that reads through a client of the service at `url`, and returns what its caller sees. */
export async function runRead(url: string, handler: Handler, setup?: Setup): Promise<RunResult> {
  return runAs({ effect: "read" }, url, handler, setup);
}

/** Runs a command that changes something, and that its caller must not repeat unchecked. */
export async function runWrite(url: string, handler: Handler, setup?: Setup): Promise<RunResult> {
  return runAs({ effect: "write", idempotency: "none" }, url, handler, setup);
}

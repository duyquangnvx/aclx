import type { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener, setGlobalProxyFromEnv } from "node:http";
import { connect, createServer as createTcpServer, type Socket } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import {
  createServer as createTlsServer,
  getCACertificates,
  setDefaultCACertificates,
} from "node:tls";

import { onTestFinished } from "vitest";
import { z } from "zod";

import { type Cli, defineCli } from "../../../index.ts";
import { type RunOptions, type RunResult, testCli } from "../../../testing.ts";
import { type ClientOptions, type Handler, sending } from "../../../tests/client-cli.ts";
import { listen } from "../../../tests/loopback.ts";
import type { LoadedCommand } from "../../definition/define.ts";

const TLS = join(import.meta.dirname, "tls");
const IDENTITY = {
  key: readFileSync(join(TLS, "key.pem")),
  cert: readFileSync(join(TLS, "certificate.pem")),
};

export const SECURE_URL = "https://service.example";

/** A server on a loopback port that speaks for itself, and returns its host and port. */
export async function startTcp(answer: (socket: Socket) => void): Promise<string> {
  const server = createTcpServer((socket) => {
    socket.on("error", () => socket.destroy());
    answer(socket);
  });
  return (await listen(server)).address;
}

/** Sends every request to an `https:` address through a proxy that answers CONNECT with `tunnel`, until the test ends. */
export async function useProxy(tunnel: (socket: Socket) => void): Promise<void> {
  const proxy = createServer().on("connect", (_request, socket: Socket) => {
    socket.on("error", () => socket.destroy());
    tunnel(socket);
  });
  const { address } = await listen(proxy);
  const restore = setGlobalProxyFromEnv({ HTTPS_PROXY: `http://${address}` });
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
  const { port } = await listen(server);
  await useProxy((socket) => {
    tunnels.push(socket);
    const upstream = connect(port, "127.0.0.1", () => {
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
  return `http://${(await listen(createServer(answer))).address}`;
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

export type Interrupt = Parameters<NonNullable<RunOptions["interrupts"]>>[0];

type Setup = RunOptions & {
  readonly client?: ClientOptions;
  readonly argv?: readonly string[];
};

type Execution = LoadedCommand["execution"];

async function runAs(
  execution: Execution,
  url: string,
  handler: Handler,
  { client = {}, argv = [], ...options }: Setup = {},
): Promise<RunResult> {
  const { commands, deps } = sending(handler, () => ({ url, ...client }), { execution });
  const status: LoadedCommand = {
    description: "Show the status",
    output: z.json(),
    execution: { effect: "read" },
    errors: [],
    run: () => null,
  };
  const cli: Cli = {
    ...defineCli({ name: "pod-yard", commands: {} }),
    commands: { ...commands, status: async () => ({ input: status.input, default: status }) },
    deps,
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

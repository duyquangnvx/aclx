import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  request,
  type RequestOptions,
  type ServerResponse,
} from "node:http";
import { request as secureRequest } from "node:https";
import type { Socket } from "node:net";
import { text } from "node:stream/consumers";
import { connect } from "node:tls";

import { expect, onTestFinished, test } from "vitest";

import { type Gateway, startGateway } from "./gateway.ts";

const LOOPBACK = "127.0.0.1";
const LARGE = "x".repeat(1_000_000);

type Answer = (incoming: IncomingMessage, response: ServerResponse) => void;

async function startServer(answer: Answer): Promise<number> {
  const server = createServer(answer).listen(0, LOOPBACK);
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port");
  return address.port;
}

const echo: Answer = (incoming, response) => {
  void text(incoming).then((body) => {
    response.writeHead(201, { "x-asked": `${incoming.method ?? ""} ${incoming.url ?? ""}` });
    response.end(body);
  });
};

async function start(answer: Answer = echo) {
  const port = await startServer(answer);
  const gateway = await startGateway(`http://${LOOPBACK}:${String(port)}`);
  onTestFinished(gateway.stop);
  return { port, gateway };
}

async function connected(proxy: number, address: string) {
  const asked = request({ host: LOOPBACK, port: proxy, method: "CONNECT", path: address });
  return new Promise<{ readonly status: number | undefined; readonly socket: Socket }>(
    (resolve, reject) => {
      asked
        .once("connect", ({ statusCode }: IncomingMessage, socket: Socket) => {
          onTestFinished(() => {
            socket.destroy();
          });
          resolve({ status: statusCode, socket });
        })
        .once("error", reject)
        .end();
    },
  );
}

async function send({ port, url, certificate }: Gateway, options: RequestOptions, body = "") {
  const { hostname } = new URL(url);
  const { socket } = await connected(port, `${hostname}:443`);
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    secureRequest({
      host: hostname,
      ...options,
      createConnection: () => connect({ socket, servername: hostname, ca: certificate }),
    })
      .once("response", resolve)
      .once("error", reject)
      .end(body);
  });
  return {
    status: response.statusCode,
    asked: response.headers["x-asked"],
    body: await text(response),
  };
}

test("passes a request for its URL on to the service, and the reply back", async () => {
  const { gateway } = await start();

  const reply = await send(gateway, { method: "POST", path: "/shows?limit=2" }, LARGE);

  expect(reply).toEqual({ status: 201, asked: "POST /shows?limit=2", body: LARGE });
});

test("closes the connection without a reply when the service does", async () => {
  const { gateway } = await start((incoming) => incoming.socket.destroy());

  await expect(send(gateway, { path: "/shows" })).rejects.toMatchObject({ code: "ECONNRESET" });
});

test("opens no tunnel to another address, that of the service on this machine included", async () => {
  const { port, gateway } = await start();
  const other = await startServer(echo);
  const { hostname } = new URL(gateway.url);
  const addresses = [
    `${LOOPBACK}:${String(other)}`,
    `${LOOPBACK}:${String(port)}`,
    `localhost:${String(other)}`,
    `${hostname}:${String(other)}`,
    `${hostname}:80`,
    `${hostname}.example.com:443`,
    "example.com:443",
  ];

  const statuses = await Promise.all(
    addresses.map(async (address) => (await connected(gateway.port, address)).status),
  );

  expect(statuses).toEqual(addresses.map(() => 403));
});

test.each(["/shows", "http://127.0.0.1/", "http://example.com/", "http://podcasts.internal/"])(
  "refuses a request for %s without a tunnel",
  async (path) => {
    const { gateway } = await start();

    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      request({ host: LOOPBACK, port: gateway.port, path })
        .once("response", resolve)
        .once("error", reject)
        .end();
    });
    response.resume();

    expect(response.statusCode).toBe(403);
  },
);

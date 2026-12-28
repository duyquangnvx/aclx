import { once } from "node:events";
import { createServer, type IncomingMessage, request, type RequestOptions } from "node:http";
import { connect } from "node:net";
import { text } from "node:stream/consumers";

import { expect, onTestFinished, test } from "vitest";

import { startGateway } from "./gateway.ts";

const LOOPBACK = "127.0.0.1";

async function startServer(name: string): Promise<number> {
  const server = createServer((incoming, response) => {
    if (incoming.url === "/lost") {
      incoming.socket.destroy();
      return;
    }
    void text(incoming).then((body) => {
      response.writeHead(201, { "x-server": name });
      response.end(`${incoming.method ?? ""} ${incoming.url ?? ""} ${body}`);
    });
  });
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port");
  return address.port;
}

async function start() {
  const service = await startServer("service");
  const gateway = await startGateway(`http://${LOOPBACK}:${String(service)}`);
  onTestFinished(gateway.stop);
  return { service, gateway };
}

async function send(options: RequestOptions, body = "") {
  const sent = request({ host: LOOPBACK, agent: false, ...options }).end(body);
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    sent.once("response", resolve).once("error", reject);
  });
  return {
    status: response.statusCode,
    server: response.headers["x-server"],
    body: await text(response),
  };
}

async function tunnel(port: number, target: string): Promise<string> {
  const socket = connect(port, LOOPBACK);
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  const head = await new Promise<Buffer>((resolve, reject) => {
    socket.once("data", resolve).once("error", reject);
  });
  const status = head.toString().split("\r\n")[0] ?? "";
  if (!status.includes("200")) return status;
  socket.write(`GET /tunnelled HTTP/1.1\r\nHost: ${target}\r\nConnection: close\r\n\r\n`);
  return text(socket);
}

test("passes a request for the service's address on to it, and its reply back", async () => {
  const { gateway } = await start();

  const reply = await send(
    { port: gateway.port, method: "POST", path: `${gateway.url}/shows?limit=2` },
    "hello",
  );

  expect(reply).toEqual({ status: 201, server: "service", body: "POST /shows?limit=2 hello" });
});

test("opens a tunnel to the service", async () => {
  const { gateway } = await start();

  const reply = await tunnel(gateway.port, `${new URL(gateway.url).hostname}:80`);

  expect(reply).toContain("GET /tunnelled");
});

test("closes the connection without a reply when the service does", async () => {
  const { gateway } = await start();

  await expect(send({ port: gateway.port, path: `${gateway.url}/lost` })).rejects.toMatchObject({
    code: "ECONNRESET",
  });
});

test("refuses every other address, that of the service on this machine included", async () => {
  const { service, gateway } = await start();
  const other = await startServer("other");
  const { hostname } = new URL(gateway.url);
  const addresses = [
    `${LOOPBACK}:${String(other)}`,
    `${LOOPBACK}:${String(service)}`,
    `localhost:${String(other)}`,
    `${hostname}:${String(other)}`,
    `${hostname}.example.com:80`,
    "example.com:443",
  ];

  const answers = await Promise.all(
    addresses.map(async (address) => ({
      requested: (await send({ port: gateway.port, path: `http://${address}/` })).status,
      tunnelled: await tunnel(gateway.port, address),
    })),
  );

  expect(answers).toEqual(
    addresses.map(() => ({ requested: 403, tunnelled: "HTTP/1.1 403 Forbidden" })),
  );
});

test("refuses a request that names no address", async () => {
  const { gateway } = await start();

  const { status } = await send({ port: gateway.port, path: "/shows" });

  expect(status).toBe(403);
});

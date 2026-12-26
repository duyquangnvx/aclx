import { once } from "node:events";
import { createServer } from "node:http";

import { onTestFinished } from "vitest";

const LOOPBACK = "127.0.0.1";

type Poll = { readonly error: string } | { readonly afterMs: number };

/** An authorization server for device codes on a loopback port, which answers each poll as the test decides: with an error, or with tokens after a while. */
export type SignInServer = { readonly url: string; readonly polls: () => number };

export async function startSignInServer(answer: (poll: number) => Poll): Promise<SignInServer> {
  let polls = 0;
  let url = "";
  const server = createServer((request, response) => {
    request.resume();
    const send = (status: number, body: Readonly<Record<string, unknown>>): void => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.url === "/.well-known/oauth-authorization-server") {
      send(200, {
        issuer: url,
        token_endpoint: `${url}/token`,
        device_authorization_endpoint: `${url}/device_authorization`,
      });
      return;
    }
    if (request.url === "/device_authorization") {
      send(200, {
        device_code: "device-Jx0c",
        user_code: "WDJB-MJHT",
        verification_uri: `${url}/device`,
        expires_in: 600,
        interval: 0,
      });
      return;
    }
    polls += 1;
    const poll = answer(polls);
    if ("error" in poll) {
      send(400, poll);
      return;
    }
    setTimeout(() => {
      send(200, { access_token: "access-Zq1s", token_type: "Bearer", expires_in: 3600 });
    }, poll.afterMs);
  });
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port");
  url = `http://${LOOPBACK}:${String(address.port)}`;
  return { url, polls: () => polls };
}

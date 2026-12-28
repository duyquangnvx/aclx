import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { text } from "node:stream/consumers";

import { onTestFinished } from "vitest";

const LOOPBACK = "127.0.0.1";
const OK = 200;
const BAD_REQUEST = 400;

type Poll =
  | { readonly error: string }
  | { readonly afterMs: number; readonly expiresInSeconds?: number };

const HOUR_IN_SECONDS = 3600;

/** An authorization server for device codes on a loopback port, which answers each poll as the test decides, once it has: with an error, or with tokens after a while. It counts the renewals and replies to each when what `reply` returns for it resolves. A refresh token works once. With `address` it says that it is there, for a test that reaches it through a proxy, and `port` is where it listens. A concurrent test passes `onTestFinished` of its own context, which stops the server. */
export type SignInServer = {
  readonly url: string;
  readonly port: number;
  readonly polls: () => number;
  readonly renewals: () => number;
};

export async function startSignInServer(
  answer: (poll: number) => Poll | Promise<Poll>,
  reply: (renewal: number) => Promise<void> = async () => {},
  onFinished: typeof onTestFinished = onTestFinished,
  address?: string,
): Promise<SignInServer> {
  let polls = 0;
  let renewals = 0;
  const { promise: renewalArrived, resolve: noticeRenewal } = Promise.withResolvers<void>();
  let url = "";
  const refreshTokens = new Set(["refresh-0"]);

  const renew = async (form: URLSearchParams): Promise<readonly [number, object]> => {
    renewals += 1;
    const renewal = renewals;
    const isKnown = refreshTokens.delete(form.get("refresh_token") ?? "");
    noticeRenewal();
    await reply(renewal);
    if (!isKnown) return [BAD_REQUEST, { error: "invalid_grant" }];
    refreshTokens.add(`refresh-${renewal}`);
    return [
      OK,
      {
        access_token: `access-${renewal}`,
        token_type: "Bearer",
        expires_in: HOUR_IN_SECONDS,
        refresh_token: `refresh-${renewal}`,
      },
    ];
  };

  const answered = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const form = new URLSearchParams(await text(request));
    const send = (status: number, body: object): void => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.url === "/.well-known/oauth-authorization-server") {
      send(OK, {
        issuer: url,
        authorization_endpoint: `${url}/authorize`,
        token_endpoint: `${url}/token`,
        device_authorization_endpoint: `${url}/device_authorization`,
        revocation_endpoint: `${url}/revoke`,
      });
      return;
    }
    if (request.url === "/device_authorization") {
      send(OK, {
        device_code: "device-Jx0c",
        user_code: "WDJB-MJHT",
        verification_uri: `${url}/device`,
        expires_in: 600,
        interval: 0,
      });
      return;
    }
    if (request.url === "/revoke") {
      send(OK, {});
      return;
    }
    if (request.url === "/renewal-arrived") {
      await renewalArrived;
      send(OK, {});
      return;
    }
    if (form.get("grant_type") === "refresh_token") {
      send(...(await renew(form)));
      return;
    }
    polls += 1;
    const poll = await answer(polls);
    if ("error" in poll) {
      send(BAD_REQUEST, poll);
      return;
    }
    setTimeout(() => {
      send(OK, {
        access_token: "access-0",
        token_type: "Bearer",
        expires_in: poll.expiresInSeconds ?? HOUR_IN_SECONDS,
        refresh_token: "refresh-0",
      });
    }, poll.afterMs);
  };
  const server = createServer((request, response) => void answered(request, response));
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  onFinished(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
  const bound = server.address();
  if (bound === null || typeof bound === "string") throw new Error("Expected a TCP port");
  const { port } = bound;
  url = address ?? `http://${LOOPBACK}:${String(port)}`;
  return { url, port, polls: () => polls, renewals: () => renewals };
}

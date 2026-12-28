import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { buffer } from "node:stream/consumers";

import type { StartingAccount } from "../accounts/accounts.ts";
import {
  type Authorization,
  type AuthorizationOperation,
  createAuthorization,
  type SignInTimes,
} from "../authorization/authorization.ts";
import { type Apply, createFaults, type Fault, type OwnFaultKind } from "../faults/faults.ts";
import type { Matched } from "../http/operation.ts";
import { problem, type Reply } from "../http/reply.ts";
import { type AppliedWrite, createLedger } from "../writes/ledger.ts";
import { createOperations, type OperationName } from "./operations.ts";

const LOOPBACK = "127.0.0.1";
const BEARER = /^Bearer (?<token>\S+)$/iu;

const UNAUTHORIZED = problem(401, "Send the account's token as Authorization: Bearer <token>.", {
  "www-authenticate": "Bearer",
});

const INVALID_TOKEN = problem(401, "The token is unknown, or it has expired or been revoked.", {
  "www-authenticate": 'Bearer error="invalid_token"',
});

/** The starting data and the faults. The README describes each fault. */
export interface PodcastServiceOptions {
  readonly accounts: readonly StartingAccount[];
  readonly processingMs: number;
  readonly faults: readonly Fault<
    OperationName | AuthorizationOperation,
    Exclude<OperationName, "getStatus">
  >[];
  readonly signIns?: Partial<SignInTimes>;
}

/**
 * A running Podcast service. `writes` lists every applied write in order, and `duplicates` those that
 * created what an earlier write in the same account had already created. `approve` and `deny` answer
 * the sign-in behind a link for a person, and return the address their browser would go on to.
 * `renewals` counts those that gave new tokens, and `revocations` those that ended a sign-in.
 */
export interface PodcastService {
  readonly url: string;
  readonly writes: () => readonly AppliedWrite<OperationName>[];
  readonly duplicates: () => readonly AppliedWrite<OperationName>[];
  readonly approve: (link: string, token: string) => string;
  readonly deny: (link: string) => string;
  readonly renewals: () => number;
  readonly revocations: () => number;
  readonly stop: () => Promise<void>;
}

interface Route {
  readonly name: OperationName;
  readonly matched: Matched;
}

async function bodyUnlessHungUp(request: IncomingMessage): Promise<Uint8Array | null> {
  try {
    return await buffer(request);
  } catch (error) {
    if (!request.destroyed) throw error;
    return null;
  }
}

function send(response: ServerResponse, reply: Reply): void {
  response.writeHead(reply.status, reply.headers).end(reply.body);
}

/** Starts a Podcast service on a free local port. */
export async function startPodcastService({
  accounts,
  processingMs,
  faults: plannedFaults,
  signIns,
}: PodcastServiceOptions): Promise<PodcastService> {
  const tokens = new Set(accounts.map((account) => account.token));
  const refusedTokens = new Set<string>();
  const stopping = new AbortController();
  const operations = createOperations(accounts, processingMs);
  const faults = createFaults(plannedFaults, stopping.signal);
  const authorization = createAuthorization(tokens, faults, signIns);
  const ledger = createLedger<OperationName>();
  const isOperationName = (name: string): name is OperationName => Object.hasOwn(operations, name);
  const names = Object.keys(operations).filter(isOperationName);

  const routeOf = (method: string | undefined, pathname: string): Route | undefined =>
    names
      .filter((name) => operations[name].method === method)
      .flatMap((name) => {
        const matched = operations[name].match(pathname);
        return matched === null ? [] : [{ name, matched }];
      })
      .at(0);

  const answer = async (
    { name, matched }: Route,
    request: IncomingMessage,
    query: URLSearchParams,
    body: Uint8Array,
    apply: Apply,
    fault: OwnFaultKind | null,
  ): Promise<Reply> => {
    if (matched.access === "public") return matched.answer();
    const sent = BEARER.exec(request.headers.authorization ?? "")?.groups?.["token"];
    if (sent === undefined) return UNAUTHORIZED;
    if (fault === "refuse-token") refusedTokens.add(sent);
    if (refusedTokens.has(sent)) return INVALID_TOKEN;
    const token = tokens.has(sent) ? sent : authorization.accountOf(sent);
    if (token === null) return INVALID_TOKEN;
    return matched.handle({
      token,
      headers: request.headers,
      query,
      body,
      create: (content, make) =>
        apply(() => {
          const created = make();
          ledger.recordCreation({ operation: name, token, id: created.id, content });
          return created;
        }),
      change: (id, content, make) =>
        apply(() => {
          const changed = make();
          if (changed.ok) ledger.recordChange({ operation: name, token, id, content });
          return changed;
        }),
    });
  };

  const replyTo = async (request: IncomingMessage, body: Uint8Array): Promise<Reply | null> => {
    const { method, headers } = request;
    const { pathname, searchParams } = new URL(`http://${LOOPBACK}${request.url ?? "/"}`);
    const origin = `http://${headers.host ?? LOOPBACK}`;
    const authorize = authorization.match({
      method,
      pathname,
      query: searchParams,
      origin,
      headers,
      body,
    });
    if (authorize !== null) return authorize();
    const route = routeOf(method, pathname);
    if (route === undefined) return problem(404, `There is no ${method ?? "GET"} ${pathname}.`);
    return faults.answer(route.name, (apply, fault) =>
      answer(route, request, searchParams, body, apply, fault),
    );
  };

  const exchange = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = await bodyUnlessHungUp(request);
    if (body === null) return;
    const reply = await replyTo(request, body);
    if (reply === null) request.socket.destroy();
    else send(response, reply);
  };

  const server = createServer((request, response) => {
    exchange(request, response).catch((error: unknown) => {
      const holdEnded = error instanceof Error && error.name === "AbortError";
      if (!stopping.signal.aborted || !holdEnded) throw error;
    });
  });
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected the Podcast service to listen on a TCP port");
  }

  const url = `http://${LOOPBACK}:${String(address.port)}`;

  const decide: Authorization["decide"] = (link, decision) => {
    if (new URL(link).port !== String(address.port)) {
      throw new Error(`Expected a link of the service at ${url}, got ${link}`);
    }
    return authorization.decide(link, decision);
  };

  return {
    url,
    writes: ledger.writes,
    duplicates: ledger.duplicates,
    approve: (link, token) => decide(link, { kind: "approved", account: token }),
    deny: (link) => decide(link, { kind: "denied" }),
    renewals: authorization.renewals,
    revocations: authorization.revocations,
    stop: async () => {
      stopping.abort();
      const closed = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      server.closeAllConnections();
      await closed;
    },
  };
}

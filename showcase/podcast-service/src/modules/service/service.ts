import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { buffer } from "node:stream/consumers";

import type { StartingAccount } from "../accounts/accounts.ts";
import { type Apply, createFaults, type Fault } from "../faults/faults.ts";
import type { Matched } from "../http/operation.ts";
import { problem, type Reply } from "../http/reply.ts";
import { type AppliedWrite, createLedger } from "../writes/ledger.ts";
import { createOperations, type OperationName } from "./operations.ts";

const LOOPBACK = "127.0.0.1";
const BEARER = /^Bearer (?<token>\S+)$/iu;

const UNAUTHORIZED = problem(401, "Send the account's token as Authorization: Bearer <token>.", {
  "www-authenticate": "Bearer",
});

/** The starting data and the faults. The README describes each fault. */
export interface PodcastServiceOptions {
  readonly accounts: readonly StartingAccount[];
  readonly processingMs: number;
  readonly faults: readonly Fault<OperationName>[];
}

/**
 * A running Podcast service. `writes` lists every applied write in order, and `duplicates` those that
 * created what an earlier write in the same account had already created.
 */
export interface PodcastService {
  readonly url: string;
  readonly writes: () => readonly AppliedWrite<OperationName>[];
  readonly duplicates: () => readonly AppliedWrite<OperationName>[];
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
}: PodcastServiceOptions): Promise<PodcastService> {
  const tokens = new Set(accounts.map((account) => account.token));
  const stopping = new AbortController();
  const operations = createOperations(accounts, processingMs);
  const faults = createFaults(plannedFaults, stopping.signal);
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
  ): Promise<Reply> => {
    if (matched.access === "public") return matched.answer();
    const token = BEARER.exec(request.headers.authorization ?? "")?.groups?.["token"];
    if (token === undefined || !tokens.has(token)) return UNAUTHORIZED;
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

  const exchange = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = await bodyUnlessHungUp(request);
    if (body === null) return;
    const { pathname, searchParams } = new URL(`http://${LOOPBACK}${request.url ?? "/"}`);
    const route = routeOf(request.method, pathname);
    if (route === undefined) {
      send(response, problem(404, `There is no ${request.method ?? "GET"} ${pathname}.`));
      return;
    }
    const reply = await faults.answer(route.name, (apply) =>
      answer(route, request, searchParams, body, apply),
    );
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

  return {
    url: `http://${LOOPBACK}:${String(address.port)}`,
    writes: ledger.writes,
    duplicates: ledger.duplicates,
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

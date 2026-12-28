import { createHttpClient, type HttpClient } from "@aclx/core/http";

interface Connection {
  readonly url: string;
  readonly token: () => Promise<string>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

/** Makes the client of the Podcast service, without sending anything. */
export function createService(connection: Connection): HttpClient {
  return createHttpClient({
    service: "the Podcast service",
    notAppliedStatuses: [503],
    ...connection,
  });
}

import type { SignedInView } from "@aclx/core";
import { createHttpClient, type HttpClient } from "@aclx/core/http";

import type { settings } from "./settings.ts";

interface Connection {
  readonly url: string;
  readonly token: SignedInView<typeof settings>["token"];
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

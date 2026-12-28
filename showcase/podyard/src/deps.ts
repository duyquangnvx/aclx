import type { SignedInView } from "@aclx/core";
import type { HttpClient } from "@aclx/core/http";

import {
  createServiceWriter,
  type ServiceWriter,
} from "./modules/service-client/service-client.ts";
import { createService } from "./service.ts";
import type { settings } from "./settings.ts";

/** Builds the clients of the Podcast service from the Settings and the sign-in, without sending anything. */
export default function createDeps({
  settings: { url, timeoutMs },
  token,
  signal,
}: SignedInView<typeof settings>) {
  const connection = { url, token, timeoutMs, signal };
  const service: HttpClient = createService(connection);
  const writer: ServiceWriter = createServiceWriter(connection);
  return { service, writer };
}

export type AppDeps = ReturnType<typeof createDeps>;

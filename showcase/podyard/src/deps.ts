import type { SignedInView } from "@aclx/core";

import {
  createServiceClient,
  type ServiceClient,
} from "./modules/service-client/service-client.ts";
import type { settings } from "./settings.ts";

/** Builds the client of the Podcast service from the Settings and the sign-in, without sending anything. */
export default function createDeps({
  settings: { url, timeoutMs },
  token,
  signal,
}: SignedInView<typeof settings>) {
  const service: ServiceClient = createServiceClient({ url, token, timeoutMs, signal });
  return { service };
}

export type AppDeps = ReturnType<typeof createDeps>;

import type { SignedInView } from "@aclx/core";
import type { HttpClient } from "@aclx/core/http";

import { createService } from "./service.ts";
import type { settings } from "./settings.ts";

/** Builds the client of the Podcast service from the Settings and the sign-in, without sending anything. */
export default function createDeps({
  settings: { url, timeoutMs },
  token,
  signal,
}: SignedInView<typeof settings>) {
  const service: HttpClient = createService({ url, token, timeoutMs, signal });
  return { service };
}

export type AppDeps = ReturnType<typeof createDeps>;

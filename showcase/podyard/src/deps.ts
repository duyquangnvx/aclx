import { fail, type HostView } from "@aclx/core";
import { z } from "zod";

import { TOKEN_VARIABLE } from "./environment.ts";
import {
  createServiceClient,
  type ServiceClient,
} from "./modules/service-client/service-client.ts";
import type { settings } from "./settings.ts";

const tokenSchema = z.string().regex(/^[\u0021-\u007e]+$/u);

/** Builds the client of the Podcast service from the Settings and the account's token, without sending anything. */
export default function createDeps({
  settings: { url, timeoutMs },
  env,
  signal,
}: HostView<typeof settings>) {
  const token = tokenSchema.safeParse(env[TOKEN_VARIABLE]);
  if (!token.success) {
    return fail("AUTH_REQUIRED", {
      message: `${TOKEN_VARIABLE} does not hold an account's token. Ask the user for one`,
    });
  }
  const service: ServiceClient = createServiceClient({ url, token: token.data, timeoutMs, signal });
  return { service };
}

export type AppDeps = Awaited<ReturnType<typeof createDeps>>;

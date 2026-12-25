import { fail, type HostView } from "@aclx/core";
import { z } from "zod";

import {
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  TIMEOUT_VARIABLE,
  TOKEN_VARIABLE,
  URL_VARIABLE,
} from "./environment.ts";
import {
  createServiceClient,
  type ServiceClient,
} from "./modules/service-client/service-client.ts";

const urlSchema = z.url({ protocol: /^https?$/u }).transform((text) => {
  const { origin, pathname } = new URL(text);
  return `${origin}${pathname.replace(/\/+$/u, "")}`;
});
const tokenSchema = z.string().regex(/^[\u0021-\u007e]+$/u);
const timeoutSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_TIMEOUT_MS)
  .default(DEFAULT_TIMEOUT_MS);

/** Builds the client of the Podcast service from the environment, without sending anything. */
export default function createDeps({ env, signal }: HostView) {
  const url = urlSchema.safeParse(env[URL_VARIABLE]);
  if (!url.success) {
    return fail("USER_ACTION_REQUIRED", {
      message: `${URL_VARIABLE} does not hold the Podcast service's URL, such as https://podcasts.example.com. Ask the user for it`,
    });
  }
  const token = tokenSchema.safeParse(env[TOKEN_VARIABLE]);
  if (!token.success) {
    return fail("AUTH_REQUIRED", {
      message: `${TOKEN_VARIABLE} does not hold an account's token. Ask the user for one`,
    });
  }
  const timeoutMs = timeoutSchema.safeParse(env[TIMEOUT_VARIABLE]);
  if (!timeoutMs.success) {
    return fail("USER_ACTION_REQUIRED", {
      message: `${TIMEOUT_VARIABLE} is not a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS}. Ask the user to correct or unset it`,
    });
  }
  const service: ServiceClient = createServiceClient({
    url: url.data,
    token: token.data,
    timeoutMs: timeoutMs.data,
    signal,
  });
  return { service };
}

export type AppDeps = Awaited<ReturnType<typeof createDeps>>;

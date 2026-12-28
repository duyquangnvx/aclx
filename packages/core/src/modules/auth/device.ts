import { z } from "zod";

import { type Attempt, failed, needsPerson } from "../envelope/attempt.ts";
import type { Clock } from "./clock.ts";
import {
  askForTokens,
  type Offer,
  OK,
  post,
  type Provider,
  type ProviderProblem,
  rejected,
  type TokenAnswer,
  unavailable,
} from "./provider.ts";
import { addressSchema, unencrypted } from "./tokens.ts";

const GRANT = "urn:ietf:params:oauth:grant-type:device_code";

const DEFAULT_INTERVAL_SECONDS = 5;
const MS_PER_SECOND = 1000;

/** What the person needs to approve on any device, and the secret `deviceCode` that the CLI polls with. */
export type Device = {
  readonly method: "device";
  readonly link: string;
  readonly shortLink: string;
  readonly code: string;
  readonly deviceCode: string;
  readonly expiresAt: number;
  readonly intervalMs: number;
};

export const deviceSchema: z.ZodType<Device> = z.strictObject({
  method: z.literal("device"),
  link: addressSchema,
  shortLink: addressSchema,
  code: z.string(),
  deviceCode: z.string(),
  expiresAt: z.number(),
  intervalMs: z.number(),
});

const authorizationSchema = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1),
  verification_uri: addressSchema,
  verification_uri_complete: addressSchema.optional(),
  expires_in: z.number().positive(),
  interval: z.number().nonnegative().optional().catch(undefined),
});

/** Asks for a device code by RFC 8628, section 3.1. */
export async function startDevice(
  { provider, scopes, deviceAuthorization: address }: Offer,
  clock: Clock,
  signal: AbortSignal,
): Promise<Attempt<Device, ProviderProblem>> {
  if (address === null) {
    const message = `The sign-in server at ${new URL(provider.token).origin} offers no sign-in with a device code. Ask the user to report it to whoever maintains this CLI`;
    return failed(needsPerson(message));
  }
  const askedAt = clock();
  const scope = scopes.join(" ");
  const reply = await post(address, provider, scope === "" ? {} : { scope }, signal);
  if (reply.kind === "unanswered") return failed(unavailable(address, reply.cause));
  const { data } = authorizationSchema.safeParse(reply.body);
  if (reply.status !== OK || data === undefined) return failed(rejected(address, reply));
  const { verification_uri: shortLink, verification_uri_complete: link = shortLink } = data;
  const obstacle = unencrypted(link) ?? unencrypted(shortLink);
  if (obstacle !== null) return failed(obstacle);
  const { interval = DEFAULT_INTERVAL_SECONDS } = data;
  return {
    ok: true,
    value: {
      method: "device",
      link,
      shortLink,
      code: data.user_code,
      deviceCode: data.device_code,
      expiresAt: askedAt + data.expires_in * MS_PER_SECOND,
      intervalMs: interval * MS_PER_SECOND,
    },
  };
}

/** Asks once whether the person has approved. */
export async function pollDevice(
  provider: Provider,
  { deviceCode }: Device,
  clock: Clock,
): Promise<TokenAnswer> {
  return askForTokens(provider, { grant_type: GRANT, device_code: deviceCode }, clock);
}

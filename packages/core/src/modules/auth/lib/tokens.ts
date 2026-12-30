import { z } from "zod";

import { needsPerson, type Unusable } from "../../envelope/attempt.ts";
import type { Written } from "../../settings/settings.ts";

/** What an access token and a refresh token can hold: the characters of RFC 6749, appendices A.12 and A.17. */
export const TOKEN_CHARACTERS: RegExp = /^[\u0020-\u007e]+$/v;

export const accessTokenSchema: z.ZodString = z
  .string()
  .regex(
    TOKEN_CHARACTERS,
    "Expected an access token, which has no line break and no character outside printable ASCII",
  );

export const addressSchema: z.ZodURL = z.url({ protocol: /^https?$/v });

const LOOPBACK = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/v;

/** Why no token may go to a server: RFC 6750, section 5.3, wants TLS, and only a loopback address does without. */
export function unencrypted(server: Written): Unusable | null {
  if (typeof server !== "string" || !URL.canParse(server)) return null;
  const { protocol, hostname } = new URL(server);
  if (protocol !== "http:" || LOOPBACK.test(hostname)) return null;
  return needsPerson(
    `No token goes to ${server}, since others can read what is sent without https. Ask the user for an https address`,
  );
}

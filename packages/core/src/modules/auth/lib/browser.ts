import { createHash, randomBytes } from "node:crypto";

import { z } from "zod";

import { type Attempt, failed, needsPerson } from "../../envelope/attempt.ts";
import type { Clock } from "./clock.ts";
import { type Expected, freePort, redirectUriAt } from "./listener.ts";
import {
  askForTokens,
  type Offer,
  type Provider,
  type ProviderProblem,
  type TokenAnswer,
} from "./provider.ts";
import { addressSchema } from "./tokens.ts";

const LINK_LIFETIME_MS = 15 * 60 * 1000;
const SECRET_BYTES = 32;

/** What the person opens on the machine that runs the CLI, where the answer arrives, and what proves that both belong together. `state` is in the link, and `verifier` nowhere but here. */
export type Browser = Expected & {
  readonly method: "browser";
  readonly link: string;
  readonly expiresAt: number;
};

export const browserSchema: z.ZodType<Browser> = z.strictObject({
  method: z.literal("browser"),
  link: addressSchema,
  redirectUri: addressSchema,
  state: z.string(),
  verifier: z.string(),
  issuer: z.strictObject({ id: z.string(), inAnswers: z.boolean() }).nullable(),
  expiresAt: z.number(),
});

function secret(): string {
  return randomBytes(SECRET_BYTES).toString("base64url");
}

/** Makes the link of an authorization request by RFC 6749, section 4.1.1, with PKCE and a redirect to a loopback address that nothing listens at yet. */
export async function startBrowser(
  { provider, scopes, authorization, issuer }: Offer,
  clock: Clock,
): Promise<Attempt<Browser, ProviderProblem>> {
  if (authorization === null) {
    const message = `The sign-in server at ${new URL(provider.token).origin} offers no sign-in in the browser. Ask the user to report it to whoever maintains this CLI`;
    return failed(needsPerson(message));
  }
  const port = await freePort();
  if (!port.ok) return port;
  const redirectUri = redirectUriAt(port.value, issuer?.id ?? authorization);
  const state = secret();
  const verifier = secret();
  const scope = scopes.join(" ");
  const parameters = {
    response_type: "code",
    client_id: provider.clientId,
    redirect_uri: redirectUri,
    ...(scope === "" ? {} : { scope }),
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  };
  const link = new URL(authorization);
  for (const [name, value] of Object.entries(parameters)) link.searchParams.set(name, value);
  const expiresAt = clock() + LINK_LIFETIME_MS;
  const { href } = link;
  return {
    ok: true,
    value: { method: "browser", link: href, redirectUri, state, verifier, issuer, expiresAt },
  };
}

/** Exchanges the code for tokens by RFC 6749, section 4.1.3, and RFC 7636, section 4.5. A server takes a code once. */
export async function redeemCode(
  provider: Provider,
  { redirectUri, verifier }: Browser,
  code: string,
  clock: Clock,
): Promise<TokenAnswer> {
  const parameters = {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  };
  return askForTokens(provider, parameters, clock);
}

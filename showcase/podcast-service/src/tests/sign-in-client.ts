import { onTestFinished, vi } from "vitest";
import { z } from "zod";

import type { PodcastService } from "../index.ts";
import { ANA } from "./client.ts";

const CLIENT_ID = "podyard";

const metadataSchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  device_authorization_endpoint: z.url(),
  revocation_endpoint: z.url(),
});

export async function metadataOf(service: PodcastService): Promise<z.infer<typeof metadataSchema>> {
  const response = await fetch(`${service.url}/.well-known/oauth-authorization-server`);
  return metadataSchema.parse(await response.json());
}

type Parameters = Readonly<Record<string, string>>;

/** Posts a form as the client `podyard`, unless the parameters name another one. */
export function post(address: string, parameters: Parameters): Promise<Response> {
  return fetch(address, {
    method: "POST",
    body: new URLSearchParams({ client_id: CLIENT_ID, ...parameters }),
  });
}

const codesSchema = z.object({
  device_code: z.string(),
  user_code: z.string(),
  verification_uri: z.url(),
  verification_uri_complete: z.url(),
  expires_in: z.number(),
  interval: z.number(),
});

type Codes = z.infer<typeof codesSchema>;

export async function codesFor(service: PodcastService): Promise<Codes> {
  const { device_authorization_endpoint: endpoint } = await metadataOf(service);
  return codesSchema.parse(await (await post(endpoint, {})).json());
}

export async function poll(
  service: PodcastService,
  codes: Codes,
  parameters: Parameters = {},
): Promise<Response> {
  const { token_endpoint: endpoint } = await metadataOf(service);
  return post(endpoint, {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: codes.device_code,
    ...parameters,
  });
}

const tokensSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  token_type: z.string(),
  expires_in: z.number(),
  scope: z.string(),
});

export async function tokensIn(response: Response): Promise<z.infer<typeof tokensSchema>> {
  return tokensSchema.parse(await response.json());
}

const RFC_6749_ERROR_TEXT = /^[ !#-[\]-~]+$/u;

const errorSchema = z.object({
  error: z.string(),
  error_description: z.string().regex(RFC_6749_ERROR_TEXT),
});

/** The code of an OAuth error, whose description must not be empty. */
export async function errorIn(response: Response): Promise<string> {
  return errorSchema.parse(await response.json()).error;
}

/** Stops the date for the rest of the test, that many seconds later than it is. */
export function passSeconds(seconds: number): void {
  if (!vi.isFakeTimers()) {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
  }
  vi.setSystemTime(Date.now() + seconds * 1000);
}

const RFC_7636_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const RFC_7636_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

export const STATE = "state 1&2";

/** The address that the service has registered for programs, with a port of the program's own. */
export function redirectUriOf({ url }: PodcastService, port = 50_123): string {
  return `http://127.0.0.1:${port}/callback/127.0.0.1:${new URL(url).port}`;
}

/** The link that `podyard` would show for a sign-in in the browser. */
export async function browserLink(
  service: PodcastService,
  parameters: Parameters = {},
): Promise<string> {
  const { authorization_endpoint: endpoint } = await metadataOf(service);
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirectUriOf(service),
    state: STATE,
    scope: "shows",
    code_challenge: RFC_7636_CHALLENGE,
    code_challenge_method: "S256",
    ...parameters,
  });
  return `${endpoint}?${query.toString()}`;
}

export function parametersOf(address: string): Parameters {
  return Object.fromEntries(new URL(address).searchParams);
}

export async function redeem(
  service: PodcastService,
  address: string,
  parameters: Parameters = {},
): Promise<Response> {
  const { token_endpoint: endpoint } = await metadataOf(service);
  return post(endpoint, {
    grant_type: "authorization_code",
    code: parametersOf(address)["code"] ?? "",
    redirect_uri: redirectUriOf(service),
    code_verifier: RFC_7636_VERIFIER,
    ...parameters,
  });
}

type SignedIn = z.infer<typeof tokensSchema>;

/** Signs in to the account of Ana through a device code. */
export async function signIn(service: PodcastService): Promise<SignedIn> {
  const codes = await codesFor(service);
  service.approve(codes.verification_uri_complete, ANA);
  return tokensIn(await poll(service, codes));
}

export async function renew(
  service: PodcastService,
  refreshToken: string,
  parameters: Parameters = {},
): Promise<Response> {
  const { token_endpoint: endpoint } = await metadataOf(service);
  return post(endpoint, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    ...parameters,
  });
}

export async function revoke(
  service: PodcastService,
  token: string,
  parameters: Parameters = {},
): Promise<Response> {
  const { revocation_endpoint: endpoint } = await metadataOf(service);
  return post(endpoint, { token, ...parameters });
}

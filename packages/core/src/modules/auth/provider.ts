import { Buffer } from "node:buffer";

import { z } from "zod";

import type { LoadedAuthOptions } from "../definition/auth.ts";
import { type Attempt, failed, needsPerson } from "../envelope/attempt.ts";
import type { Details } from "../envelope/catalog.ts";
import type { Obstacle } from "../envelope/obstacle.ts";
import { errorCode } from "../workspace/workspace.ts";
import type { Clock } from "./clock.ts";
import { accessTokenSchema, addressSchema, unencrypted } from "./tokens.ts";

/** The longest that one request to a provider takes. */
export const ANSWER_TIMEOUT_MS = 10_000;

const MS_PER_SECOND = 1000;
export const OK = 200;
const TOO_MANY_REQUESTS = 429;
const SERVER_ERRORS = 500;

const METADATA_PATH = "/.well-known/oauth-authorization-server";

/** What a later request about a sign-in needs beside the token or the code, so that it depends on no code of the app and on no metadata: who the CLI is to the authorization server, and where the server takes the request. `revocation` is null for a server that ends no tokens. */
export type Provider = {
  readonly clientId: string;
  readonly clientSecret: string | null;
  readonly token: string;
  readonly revocation: string | null;
};

export const providerSchema: z.ZodType<Provider> = z.strictObject({
  clientId: z.string(),
  clientSecret: z.string().nullable(),
  token: addressSchema,
  revocation: addressSchema.nullable(),
});

export type ProviderProblem = Extract<
  Obstacle,
  { readonly code: "UNAVAILABLE" | "USER_ACTION_REQUIRED" }
>;

/** Who the authorization server says it is, by its metadata. With `inAnswers` it promises to name itself in each answer that reaches the CLI through a browser (RFC 9207). */
export type Issuer = { readonly id: string; readonly inAnswers: boolean };

/** What the app's module says about its authorization server, with what its metadata adds. `issuer` is null for a server without metadata. */
export type Offer = {
  readonly provider: Provider;
  readonly scopes: readonly string[];
  readonly authorization: string | null;
  readonly deviceAuthorization: string | null;
  readonly issuer: Issuer | null;
};

const declaredSchema = z.intersection(
  z.object({
    clientId: z.string().min(1),
    clientSecret: z.string().min(1).optional(),
    scopes: z.array(z.string()),
  }),
  z.union([
    z.object({ issuer: addressSchema, endpoints: z.undefined().optional() }),
    z.object({
      issuer: z.undefined().optional(),
      endpoints: z.object({
        token: addressSchema,
        revocation: addressSchema.optional(),
        authorization: addressSchema.optional(),
        deviceAuthorization: addressSchema.optional(),
      }),
    }),
  ]),
);

const metadataSchema = z.object({
  issuer: z.string(),
  token_endpoint: addressSchema,
  revocation_endpoint: addressSchema.optional(),
  authorization_endpoint: addressSchema.optional(),
  device_authorization_endpoint: addressSchema.optional(),
  authorization_response_iss_parameter_supported: z.boolean().default(false),
});

type Endpoints = Pick<Provider, "token" | "revocation"> &
  Pick<Offer, "authorization" | "deviceAuthorization" | "issuer">;

const OAUTH_ERRORS = [
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unauthorized_client",
  "unsupported_grant_type",
  "invalid_scope",
  "authorization_pending",
  "slow_down",
  "access_denied",
  "expired_token",
] as const;

export type OAuthError = (typeof OAUTH_ERRORS)[number];

const errorSchema = z.object({ error: z.enum(OAUTH_ERRORS) });

function errorIn(body: unknown): OAuthError | null {
  return errorSchema.safeParse(body).data?.error ?? null;
}

type Unanswered = Details<"UNAVAILABLE">["cause"];

type NoAnswer = { readonly kind: "unanswered"; readonly cause: Unanswered };

/** The answer to one request, or why there is none. `body` is null when it is not JSON, and `error` when it holds no error that OAuth defines, whatever the status. */
export type Reply =
  | {
      readonly kind: "answered";
      readonly status: number;
      readonly body: unknown;
      readonly error: OAuthError | null;
    }
  | NoAnswer;

const CONNECTION_TIMEOUTS: ReadonlySet<string | undefined> = new Set([
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function jsonIn(text: string): unknown {
  try {
    const json: unknown = JSON.parse(text);
    return json;
  } catch {
    return null;
  }
}

async function request(
  address: string,
  init: Pick<RequestInit, "method" | "body" | "headers">,
  signal?: AbortSignal,
): Promise<Reply> {
  const timeUp = new AbortController();
  const timer = setTimeout(() => {
    timeUp.abort();
  }, ANSWER_TIMEOUT_MS);
  const stop = signal === undefined ? timeUp.signal : AbortSignal.any([timeUp.signal, signal]);
  try {
    const response = await fetch(address, { ...init, redirect: "manual", signal: stop });
    const { status } = response;
    const body = jsonIn(await response.text());
    const error = errorIn(body);
    const overloaded = status === TOO_MANY_REQUESTS || status >= SERVER_ERRORS;
    return overloaded && error === null
      ? { kind: "unanswered", cause: "upstream" }
      : { kind: "answered", status, body, error };
  } catch (thrown) {
    const code = thrown instanceof Error ? errorCode(thrown.cause) : undefined;
    const late = timeUp.signal.aborted || CONNECTION_TIMEOUTS.has(code);
    return { kind: "unanswered", cause: late ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

const UNANSWERED: Readonly<Record<Unanswered, string>> = {
  timeout: "did not answer in time",
  network: "could not be reached",
  upstream: "could not answer",
};

export function unavailable(address: string, cause: Unanswered): ProviderProblem {
  const message = `The sign-in server at ${new URL(address).origin} ${UNANSWERED[cause]}`;
  return { code: "UNAVAILABLE", message, details: { cause } };
}

/** The problem of an answer that a person has to look into. It names only an error that OAuth defines, since any other text of the server could repeat a secret. */
export function rejected(
  address: string,
  { status, error }: { readonly status: number; readonly error: OAuthError | null },
): ProviderProblem {
  const said = error === null ? `HTTP status ${status}` : `'${error}'`;
  return needsPerson(
    `${address} answered the sign-in with ${said}. Ask the user to report it to whoever maintains this CLI or that server`,
  );
}

function unsafe(addresses: readonly (string | null)[]): ProviderProblem | null {
  for (const address of addresses) {
    const obstacle = address === null ? null : unencrypted(address);
    if (obstacle !== null) return obstacle;
  }
  return null;
}

function metadataAddress(issuer: string): string {
  const { origin, pathname } = new URL(issuer);
  return `${origin}${METADATA_PATH}${pathname.replace(/\/$/v, "")}`;
}

async function published(
  issuer: string,
  signal: AbortSignal,
): Promise<Attempt<Endpoints, ProviderProblem>> {
  const obstacle = unsafe([issuer]);
  if (obstacle !== null) return failed(obstacle);
  const address = metadataAddress(issuer);
  const reply = await request(address, { headers: { accept: "application/json" } }, signal);
  if (reply.kind === "unanswered") return failed(unavailable(address, reply.cause));
  const { data } = metadataSchema.safeParse(reply.body);
  if (reply.status !== OK || data === undefined) {
    const message = `${address} does not describe how to sign in (HTTP status ${reply.status}). Ask the user whether the CLI has the right server`;
    return failed(needsPerson(message));
  }
  if (data.issuer !== issuer) {
    const message = `${address} describes another server than ${issuer}, so nothing was sent to it. Ask the user whether the CLI has the right server`;
    return failed(needsPerson(message));
  }
  return {
    ok: true,
    value: {
      token: data.token_endpoint,
      revocation: data.revocation_endpoint ?? null,
      authorization: data.authorization_endpoint ?? null,
      deviceAuthorization: data.device_authorization_endpoint ?? null,
      issuer: { id: issuer, inAnswers: data.authorization_response_iss_parameter_supported },
    },
  };
}

/** Finds out how to sign in to the server that the app's module names. Only the issuer is asked, and an address that a secret must not go to is a problem. */
export async function offerOf(
  options: LoadedAuthOptions,
  signal: AbortSignal,
): Promise<Attempt<Offer, ProviderProblem>> {
  const declared = declaredSchema.safeParse(options);
  if (!declared.success) {
    throw new TypeError(
      `The auth module expected to return clientId, scopes and either issuer or endpoints\n${z.prettifyError(declared.error)}`,
    );
  }
  const { clientId, clientSecret = null, scopes, issuer, endpoints: given } = declared.data;
  const found: Attempt<Endpoints, ProviderProblem> =
    given === undefined
      ? await published(issuer, signal)
      : {
          ok: true,
          value: {
            token: given.token,
            revocation: given.revocation ?? null,
            authorization: given.authorization ?? null,
            deviceAuthorization: given.deviceAuthorization ?? null,
            issuer: null,
          },
        };
  if (!found.ok) return found;
  const { token, revocation, ...rest } = found.value;
  const obstacle = unsafe([token, revocation, rest.authorization, rest.deviceAuthorization]);
  if (obstacle !== null) return failed(obstacle);
  const provider = { clientId, clientSecret, token, revocation };
  return { ok: true, value: { provider, scopes, ...rest } };
}

function formEncoded(text: string): string {
  return new URLSearchParams({ "": text }).toString().slice("=".length);
}

/** Posts a form as the CLI's client: by RFC 6749, section 2.3.1, a secret goes into the header, which every server that gives one out has to take. */
export async function post(
  address: string,
  { clientId, clientSecret }: Pick<Provider, "clientId" | "clientSecret">,
  parameters: Readonly<Record<string, string>>,
  signal?: AbortSignal,
): Promise<Reply> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (clientSecret !== null) {
    const credentials = `${formEncoded(clientId)}:${formEncoded(clientSecret)}`;
    headers["authorization"] = `Basic ${Buffer.from(credentials).toString("base64")}`;
  }
  const body = new URLSearchParams({ ...parameters, client_id: clientId });
  return request(address, { method: "POST", headers, body }, signal);
}

/** When an access token expires, and from when on it is better renewed, since a request on its way takes time too. Both are milliseconds since the epoch. */
export type Lifetime = { readonly renewAt: number; readonly expiresAt: number };

export const lifetimeSchema: z.ZodType<Lifetime> = z.strictObject({
  renewAt: z.number(),
  expiresAt: z.number(),
});

const LONGEST_MARGIN_MS = 60_000;
const MARGIN_SHARE = 0.1;

function lifetimeOf(askedAt: number, seconds: number): Lifetime {
  const lifetimeMs = seconds * MS_PER_SECOND;
  const expiresAt = askedAt + lifetimeMs;
  return { renewAt: expiresAt - Math.min(LONGEST_MARGIN_MS, lifetimeMs * MARGIN_SHARE), expiresAt };
}

/** What a server gives for a sign-in: `refresh` is null when the access token cannot be renewed, and `lifetime` when the server does not say how long it lives. */
export type Tokens = {
  readonly access: string;
  readonly refresh: string | null;
  readonly lifetime: Lifetime | null;
};

const tokensSchema = z.object({
  access_token: accessTokenSchema,
  token_type: z.string().regex(/^bearer$/iv),
  expires_in: z.coerce.number().positive().optional().catch(undefined),
  refresh_token: accessTokenSchema.optional(),
});

/** What the token endpoint answers: tokens, an error, or nothing usable, such as a token that is no Bearer token. */
export type TokenAnswer =
  | { readonly kind: "granted"; readonly tokens: Tokens }
  | { readonly kind: "refused"; readonly status: number; readonly error: OAuthError | null }
  | NoAnswer;

/** Asks the token endpoint once. The tokens exist only in the answer, so the caller must not cut the request off. */
export async function askForTokens(
  provider: Provider,
  parameters: Readonly<Record<string, string>>,
  clock: Clock,
): Promise<TokenAnswer> {
  const askedAt = clock();
  const reply = await post(provider.token, provider, parameters);
  if (reply.kind === "unanswered") return reply;
  const { status, body, error } = reply;
  if (error !== null || status !== OK) return { kind: "refused", status, error };
  const { data } = tokensSchema.safeParse(body);
  if (data === undefined) return { kind: "unanswered", cause: "upstream" };
  const { access_token: access, refresh_token: refresh = null, expires_in: seconds } = data;
  const lifetime = seconds === undefined ? null : lifetimeOf(askedAt, seconds);
  return { kind: "granted", tokens: { access, refresh, lifetime } };
}

/** Asks the server to end the sign-in, by RFC 7009, where it has an address for that. False when it did not confirm it. */
export async function revoke(
  provider: Provider,
  { access, refresh }: Pick<Tokens, "access" | "refresh">,
  signal?: AbortSignal,
): Promise<boolean> {
  if (provider.revocation === null) return true;
  const hint = refresh === null ? "access_token" : "refresh_token";
  const parameters = { token: refresh ?? access, token_type_hint: hint };
  const reply = await post(provider.revocation, provider, parameters, signal);
  return reply.kind === "answered" && reply.status === OK;
}

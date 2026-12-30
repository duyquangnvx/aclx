import { Buffer } from "node:buffer";

import { z } from "zod";

import type { LoadedAuthOptions } from "../../definition/auth.ts";
import { type Attempt, failed, needsPerson } from "../../envelope/attempt.ts";
import type { Obstacle } from "../../envelope/obstacle.ts";
import { contentOf } from "../../exchange/content.ts";
import { exchange, type HttpRequest, type NoReply } from "../../exchange/exchange.ts";
import { type Silence, silenceOf, starting } from "../../exchange/silence.ts";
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

type NoAnswer = {
  readonly kind: "unanswered";
  readonly problem: ProviderProblem;
  readonly isTimeout: boolean;
};

/** The answer to one request, or why there is none. `body` is null when it is not JSON, and `error` when it holds no error that OAuth defines, whatever the status. */
export type Reply =
  | {
      readonly kind: "answered";
      readonly status: number;
      readonly body: unknown;
      readonly error: OAuthError | null;
    }
  | NoAnswer;

const CONNECTION_TIMEOUT = "ETIMEDOUT";

function jsonIn(written: Uint8Array): unknown {
  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(written));
    return json;
  } catch {
    return null;
  }
}

function placeOf(address: URL): string {
  return `the sign-in server at ${address.origin}`;
}

function overloaded(address: URL): NoAnswer {
  const message = starting(`${placeOf(address)} could not answer`);
  const problem = { code: "UNAVAILABLE", message, details: { cause: "upstream" } } as const;
  return { kind: "unanswered", problem, isTimeout: false };
}

function problemOf(silence: Silence): ProviderProblem {
  const { what } = silence;
  if (!silence.lasting) {
    return { code: "UNAVAILABLE", message: what, details: { cause: silence.cause } };
  }
  const { cause, advice } = silence;
  const message = `${what}. ${advice}`;
  return { code: "UNAVAILABLE", message, details: { cause }, strategy: "manual" };
}

function unanswered(noReply: NoReply, address: URL): NoAnswer {
  if (noReply.kind === "not-http") {
    const message = `${address.origin} did not answer the sign-in with HTTP. Ask the user whether the CLI has the right server`;
    return { kind: "unanswered", problem: needsPerson(message), isTimeout: false };
  }
  const place = placeOf(address);
  const silence = silenceOf(noReply, { name: place, place, timeoutMs: ANSWER_TIMEOUT_MS });
  const isTimeout =
    noReply.kind === "timeout" || ("reason" in noReply && noReply.reason === CONNECTION_TIMEOUT);
  return { kind: "unanswered", problem: problemOf(silence), isTimeout };
}

async function request(asked: HttpRequest, signal: AbortSignal | undefined): Promise<Reply> {
  const { address } = asked;
  const answer = await exchange(asked, { timeoutMs: ANSWER_TIMEOUT_MS, signal });
  if (answer.kind !== "reply") return unanswered(answer, address);
  const { status, body: written } = answer;
  const isWhole = written instanceof Uint8Array;
  const body = isWhole ? jsonIn(written) : null;
  const error = errorIn(body);
  if (error === null && (status === TOO_MANY_REQUESTS || status >= SERVER_ERRORS)) {
    return overloaded(address);
  }
  return isWhole ? { kind: "answered", status, body, error } : unanswered(written, address);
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
  const headers = new Headers({ accept: "application/json" });
  const reply = await request({ method: "GET", address: new URL(address), headers }, signal);
  if (reply.kind === "unanswered") return failed(reply.problem);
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

function formEncoded(value: string): string {
  return new URLSearchParams({ "": value }).toString().slice("=".length);
}

/** Posts a form as the CLI's client: by RFC 6749, section 2.3.1, a secret goes into the header, which every server that gives one out has to take. */
export async function post(
  address: string,
  { clientId, clientSecret }: Pick<Provider, "clientId" | "clientSecret">,
  parameters: Readonly<Record<string, string>>,
  signal?: AbortSignal,
): Promise<Reply> {
  const headers = new Headers({
    accept: "application/json",
    "content-type": "application/x-www-form-urlencoded",
  });
  if (clientSecret !== null) {
    const credentials = `${formEncoded(clientId)}:${formEncoded(clientSecret)}`;
    headers.set("authorization", `Basic ${Buffer.from(credentials).toString("base64")}`);
  }
  const form = new URLSearchParams({ ...parameters, client_id: clientId }).toString();
  const body = contentOf([new TextEncoder().encode(form)]);
  return request({ method: "POST", address: new URL(address), headers, body }, signal);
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
  if (data === undefined) return overloaded(new URL(provider.token));
  const { access_token: access, refresh_token: refresh = null, expires_in: seconds } = data;
  const lifetime = seconds === undefined ? null : lifetimeOf(askedAt, seconds);
  return { kind: "granted", tokens: { access, refresh, lifetime } };
}

/** Asks the server to end the sign-in, by RFC 7009, where it has an address for that, and gives the problem when it did not confirm it. */
export async function revoke(
  provider: Provider,
  { access, refresh }: Pick<Tokens, "access" | "refresh">,
  signal?: AbortSignal,
): Promise<ProviderProblem | null> {
  if (provider.revocation === null) return null;
  const hint = refresh === null ? "access_token" : "refresh_token";
  const parameters = { token: refresh ?? access, token_type_hint: hint };
  const reply = await post(provider.revocation, provider, parameters, signal);
  if (reply.kind === "unanswered") return reply.problem;
  return reply.status === OK ? null : rejected(provider.revocation, reply);
}

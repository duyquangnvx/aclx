import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { text } from "node:stream/consumers";
import { gzipSync } from "node:zlib";

import { onTestFinished } from "vitest";
import { z } from "zod";

import type { AuthOptions, Cli, SettingsOf } from "../../../index.ts";
import type { RunOptions, RunResult, TestClient, TestOptions } from "../../../testing.ts";
import { ANA, clientOf, cliWith, setProfile } from "./service.ts";

export const ACCESS_TOKEN = "access-Zq1s";
const REFRESH_TOKEN = "refresh-W8ub";
const DEVICE_CODE = "device-Jx0c";
export const AUTHORIZATION_CODE = "code-K3vd";
export const USER_CODE = "WDJB-MJHT";
export const CLIENT_SECRET = "client-S3cr:et/7";

const SECRETS = [ACCESS_TOKEN, REFRESH_TOKEN, DEVICE_CODE, AUTHORIZATION_CODE, CLIENT_SECRET];

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const FORM = "application/x-www-form-urlencoded";
const LOOPBACK = "127.0.0.1";
const SOON_MS = 5;

type Json = Readonly<Record<string, unknown>>;

/** What the provider does with one request: answer it, close the connection, or leave it open. */
export type Answer =
  | { readonly status: number; readonly body: Json | string; readonly afterMs?: number }
  | "drop"
  | "hang";

type Received = {
  readonly path: string;
  readonly form: Readonly<Record<string, string>>;
  readonly authorization: string | null;
};

export type Script = {
  readonly metadata?: Json | ((url: string) => Answer);
  readonly device?: Json | Answer;
  readonly token?: (poll: number) => Answer | undefined;
  readonly renewal?: (renewal: number) => Answer | undefined | Promise<Answer | undefined>;
  readonly revocation?: Answer;
  readonly shows?: (authorization: string | null, body: string) => Answer | undefined;
};

function accountOf(authorization: string | null): Answer {
  return authorization?.startsWith(`Bearer ${ACCESS_TOKEN}`) === true
    ? { status: 200, body: ANA }
    : { status: 401, body: {} };
}

type Parameters = Readonly<Record<string, string | undefined>>;

/** An authorization server on a loopback port that also is the service, with every request that reached it. `allow` approves the sign-in behind a link for the browser and gives the address the browser goes on to, with these parameters changed; nothing requests it. */
export type Provider = {
  readonly url: string;
  readonly received: readonly Received[];
  readonly polls: () => number;
  readonly renewals: () => number;
  readonly approve: () => void;
  readonly allow: (link: string, parameters?: Parameters) => string;
  readonly stop: () => Promise<void>;
};

export function oauthError(error: string, status = 400): Answer {
  return { status, body: { error, error_description: `No, not for ${DEVICE_CODE}` } };
}

const TOKENS: Json = {
  access_token: ACCESS_TOKEN,
  token_type: "bearer",
  expires_in: 3600,
  refresh_token: REFRESH_TOKEN,
};

export function granted(rest: Json = {}, afterMs = 0): Answer {
  return { status: 200, body: { ...TOKENS, ...rest }, afterMs };
}

function isAnswer(value: Json | Answer): value is Answer {
  return typeof value === "string" || "status" in value;
}

function send(response: ServerResponse, answer: Answer, isCompressed: boolean): void {
  if (answer === "hang") return;
  if (answer === "drop") {
    response.destroy();
    return;
  }
  const { status, body, afterMs = 0 } = answer;
  const reply = (): void => {
    const written = typeof body === "string" ? body : JSON.stringify(body);
    response.setHeader("content-type", "application/json");
    if (isCompressed) response.setHeader("content-encoding", "gzip");
    response.writeHead(status).end(isCompressed ? gzipSync(written) : written);
  };
  if (afterMs === 0) reply();
  else setTimeout(reply, afterMs);
}

type Allowed = {
  readonly redirectUri: string | null;
  readonly clientId: string | null;
  readonly challenge: string | null;
};

function matches({ redirectUri, clientId, challenge }: Allowed, form: Received["form"]): boolean {
  const digest = createHash("sha256").update(form["code_verifier"] ?? "");
  return (
    form["code"] === AUTHORIZATION_CODE &&
    form["redirect_uri"] === redirectUri &&
    form["client_id"] === clientId &&
    digest.digest("base64url") === challenge
  );
}

/** Starts a provider that keeps to RFC 8628 and RFC 7636, except where the script says otherwise: it answers a poll as pending until `approve`, and gives the tokens once, for a device code or for the code of `allow`. It takes a form only as one, and compresses each answer unless it is asked not to. It renews them with the latest refresh token only, for new ones that end in the number of the renewal. */
export async function startProvider(script: Script = {}): Promise<Provider> {
  const received: Received[] = [];
  let approved = false;
  let spent = false;
  let polls = 0;
  let renewals = 0;
  let refreshToken = REFRESH_TOKEN;
  let started = 0;
  let allowed: Allowed | null = null;
  let url = "";

  const metadata = (): Answer => {
    if (typeof script.metadata === "function") return script.metadata(url);
    const body = {
      issuer: url,
      authorization_endpoint: `${url}/authorize`,
      authorization_response_iss_parameter_supported: true,
      token_endpoint: `${url}/token`,
      device_authorization_endpoint: `${url}/device_authorization`,
      revocation_endpoint: `${url}/revoke`,
      ...script.metadata,
    };
    return { status: 200, body };
  };

  const device = (): Answer => {
    const { device: scripted = {} } = script;
    if (isAnswer(scripted)) return scripted;
    started += 1;
    approved &&= !spent;
    spent = false;
    const code = started === 1 ? USER_CODE : `${USER_CODE}-${started}`;
    const body = {
      device_code: DEVICE_CODE,
      user_code: code,
      verification_uri: `${url}/device`,
      verification_uri_complete: `${url}/device?user_code=${code}`,
      expires_in: 600,
      interval: 0,
      ...scripted,
    };
    return { status: 200, body };
  };

  const poll = (): Answer => {
    polls += 1;
    const scripted = script.token?.(polls);
    if (scripted !== undefined) return scripted;
    if (spent) return oauthError("invalid_grant");
    if (!approved) return oauthError("authorization_pending");
    spent = true;
    return granted();
  };

  const renew = async (sent: string | undefined): Promise<Answer> => {
    renewals += 1;
    const renewal = renewals;
    const scripted = await script.renewal?.(renewal);
    if (scripted !== undefined) return scripted;
    if (sent !== refreshToken) return oauthError("invalid_grant");
    refreshToken = `${REFRESH_TOKEN}-${renewal}`;
    return granted({ access_token: `${ACCESS_TOKEN}-${renewal}`, refresh_token: refreshToken });
  };

  const redeem = (form: Received["form"]): Answer => {
    polls += 1;
    const scripted = script.token?.(polls);
    if (scripted !== undefined) return scripted;
    if (allowed === null || !matches(allowed, form)) return oauthError("invalid_grant");
    allowed = null;
    return granted();
  };

  const allow = (link: string, parameters: Parameters = {}): string => {
    const query = new URL(link).searchParams;
    const redirectUri = query.get("redirect_uri");
    allowed = {
      redirectUri,
      clientId: query.get("client_id"),
      challenge: query.get("code_challenge"),
    };
    const given = {
      code: AUTHORIZATION_CODE,
      state: query.get("state") ?? "",
      iss: url,
      ...parameters,
    };
    const address = new URL(redirectUri ?? "");
    for (const [name, value] of Object.entries(given)) {
      if (value !== undefined) address.searchParams.set(name, value);
    }
    return address.href;
  };

  const tokenFor = async (form: Received["form"]): Promise<Answer> => {
    const { grant_type: grant } = form;
    if (grant === DEVICE_GRANT) return poll();
    if (grant === "refresh_token") return renew(form["refresh_token"]);
    return grant === "authorization_code" ? redeem(form) : oauthError("unsupported_grant_type");
  };

  const answerTo = async (
    { path, form, authorization }: Received,
    body: string,
  ): Promise<Answer> => {
    switch (path) {
      case "/.well-known/oauth-authorization-server":
        return metadata();
      case "/device_authorization":
        return device();
      case "/token":
        return tokenFor(form);
      case "/revoke":
        return script.revocation ?? { status: 200, body: {} };
      case "/shows":
        return script.shows?.(authorization, body) ?? accountOf(authorization);
      default:
        return accountOf(authorization);
    }
  };

  const server = createServer((request, response) => {
    void text(request).then(async (body) => {
      const { url: path = "/", headers } = request;
      const isForm = headers["content-type"]?.startsWith(FORM) === true;
      const form = Object.fromEntries(new URLSearchParams(isForm ? body : ""));
      const asked = { path, form, authorization: headers.authorization ?? null };
      received.push(asked);
      send(response, await answerTo(asked, body), headers["accept-encoding"] !== "identity");
    });
  });
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port");
  url = `http://${LOOPBACK}:${String(address.port)}`;
  const stop = async (): Promise<void> => {
    if (!server.listening) return;
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  };
  onTestFinished(stop);
  return {
    url,
    received,
    polls: () => polls,
    renewals: () => renewals,
    approve: () => {
      approved = true;
    },
    allow,
    stop,
  };
}

const settings = {
  url: z.url().describe("The service's URL"),
  team: z.string().optional(),
};

type Settings = SettingsOf<typeof settings>;

export type Options = AuthOptions<"device" | "token">;

async function whoIs(url: string, token: string): Promise<typeof ANA> {
  const response = await fetch(`${url}/account`, { headers: { authorization: `Bearer ${token}` } });
  return z.object({ id: z.string(), name: z.string() }).parse(await response.json());
}

type Client = Pick<Options, "clientId" | "clientSecret" | "scopes" | "identify">;

/** All that the options hold beside the server. */
export function clientAt(url: string, rest: Partial<Client> = {}): Client {
  return {
    clientId: "pod-yard",
    scopes: ["shows"],
    identify: async (token) => whoIs(url, token),
    ...rest,
  };
}

function deviceOptions(url: string): Options {
  return { issuer: url, ...clientAt(url) };
}

type Methods = NonNullable<Cli["auth"]>["methods"];

export function deviceCli(
  optionsOf: (url: string) => Options = deviceOptions,
  methods: Methods = ["device", "token"],
): Cli {
  return cliWith({
    auth: {
      server: "url",
      methods,
      load: async () => ({ default: ({ url }: Settings) => optionsOf(url) }),
    },
  });
}

export const LOGIN: readonly string[] = ["self", "auth", "login"];
export const FINISH: readonly string[] = ["self", "auth", "finish"];
export const LOGOUT: readonly string[] = ["self", "auth", "logout", "--yes"];

/** A client whose Profile `live` names the provider. */
export async function deviceClient(
  { url }: Provider,
  cli: Cli = deviceCli(),
  options: TestOptions = {},
): Promise<TestClient> {
  const client = clientOf(cli, options);
  await setProfile(client, "live", url);
  return client;
}

/** A client whose Profile `live` a person has signed in to the provider. */
export async function signedInClient(
  provider: Provider,
  cli: Cli = deviceCli(),
  options: TestOptions = {},
): Promise<TestClient> {
  const client = await deviceClient(provider, cli, options);
  await client.run(LOGIN);
  provider.approve();
  await client.run(FINISH);
  return client;
}

/** The access tokens that reached the service, in order. */
export function sentTo({ received }: Provider, path = "/shows"): readonly string[] {
  return received
    .filter((request) => request.path === path)
    .map(({ authorization }) => authorization?.slice("Bearer ".length) ?? "");
}

/** The Runs of a client, each with `--debug`, and all they wrote. */
export function recorded(client: TestClient): {
  readonly run: (argv: readonly string[], options?: RunOptions) => Promise<RunResult>;
  readonly output: () => string;
} {
  const written: string[] = [];
  return {
    run: async (argv, options) => {
      const result = await client.run([...argv, "--debug"], options);
      written.push(result.stdout, result.stderr);
      return result;
    },
    output: () => written.join(""),
  };
}

export function secretsIn(output: string): readonly string[] {
  return SECRETS.filter((secret) => output.includes(secret));
}

/** Resolves once the condition holds. */
export async function until(holds: () => boolean): Promise<void> {
  while (!holds()) {
    await new Promise((resolve) => {
      setTimeout(resolve, SOON_MS);
    });
  }
}

import type { IncomingHttpHeaders } from "node:http";

import { z } from "zod";

import type { Apply, Faults, SignInFaultKind } from "../faults/faults.ts";
import { json, type Reply } from "../http/reply.ts";
import { codeSchema, createBrowserSignIns } from "./browser.ts";
import { createDeviceSignIns } from "./device.ts";
import { type AccessTokenSeconds, createGrants, type Granted } from "./grants.ts";
import { createPerson, type Person, type SignInLink } from "./person.ts";
import { ANOTHER_ISSUER, formOf, readParameters, refusal, unstored } from "./protocol.ts";

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const SCOPE = "shows";

/** How long what a sign-in gives lives, and how often a device code may be asked about. */
export interface SignInTimes {
  readonly accessTokenSeconds: AccessTokenSeconds;
  readonly deviceCodeSeconds: number;
  readonly authorizationCodeSeconds: number;
  readonly pollSeconds: number;
}

const DEFAULT_TIMES: SignInTimes = {
  accessTokenSeconds: [3600],
  deviceCodeSeconds: 600,
  authorizationCodeSeconds: 600,
  pollSeconds: 5,
};

interface PublicRequest extends SignInLink {
  readonly method: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: Uint8Array;
}

export type AuthorizationOperation =
  | "getMetadata"
  | "startDeviceSignIn"
  | "pollDeviceSignIn"
  | "redeemCode"
  | "renewTokens"
  | "revokeToken";

type Respond = () => Promise<Reply | null>;

/** `match` returns null for another part of the service's request, and a null reply closes the connection. */
export interface Authorization {
  readonly match: (request: PublicRequest) => Respond | null;
  readonly accountOf: (accessToken: string) => string | null;
  readonly decide: Person["decide"];
  readonly renewals: () => number;
  readonly revocations: () => number;
}

const deviceSchema = z.object({ client_id: z.string() });
const pollSchema = z.object({ client_id: z.string(), device_code: z.string() });
const renewalSchema = z.object({ client_id: z.string(), refresh_token: z.string() });
const revocationSchema = z.object({ client_id: z.string(), token: z.string() });

const UNSUPPORTED_GRANT = refusal(
  "unsupported_grant_type",
  `The service knows the grant types authorization_code, refresh_token and ${DEVICE_GRANT}.`,
);

function metadata(origin: string, fault: SignInFaultKind | null): Reply {
  return json(200, {
    issuer: fault === "send-wrong-issuer" ? ANOTHER_ISSUER : origin,
    authorization_endpoint: `${origin}/authorize`,
    token_endpoint: `${origin}/token`,
    device_authorization_endpoint: `${origin}/device_authorization`,
    revocation_endpoint: `${origin}/revoke`,
    scopes_supported: [SCOPE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token", DEVICE_GRANT],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  });
}

function tokenReply(granted: Granted): Reply {
  if (!granted.ok) return refusal(granted.error, granted.description);
  const { accessToken, refreshToken, expiresIn } = granted.tokens;
  return unstored(200, {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: expiresIn,
    refresh_token: refreshToken,
    scope: SCOPE,
  });
}

export function createAuthorization(
  accounts: ReadonlySet<string>,
  faults: Faults<AuthorizationOperation>,
  times: Partial<SignInTimes> = {},
): Authorization {
  const { accessTokenSeconds, deviceCodeSeconds, authorizationCodeSeconds, pollSeconds } = {
    ...DEFAULT_TIMES,
    ...times,
  };
  const grants = createGrants(accessTokenSeconds);
  const devices = createDeviceSignIns(grants, deviceCodeSeconds, pollSeconds);
  const browsers = createBrowserSignIns(grants, authorizationCodeSeconds);
  const person = createPerson(accounts, faults, browsers, devices);

  const responding =
    <T>(
      name: AuthorizationOperation,
      schema: z.ZodType<T>,
      form: URLSearchParams,
      reply: (input: T, apply: Apply, fault: SignInFaultKind | null) => Promise<Reply>,
    ): Respond =>
    () =>
      faults.answer(name, async (apply, fault) => {
        const input = readParameters(schema, form);
        return input.ok
          ? reply(input.value, apply, fault)
          : refusal("invalid_request", input.reason);
      });

  const startDeviceSignIn = (form: URLSearchParams, origin: string): Respond =>
    responding("startDeviceSignIn", deviceSchema, form, async (input, apply) => {
      const { deviceCode, userCode } = await apply(() => devices.start(input.client_id));
      return unstored(200, {
        device_code: deviceCode,
        user_code: userCode,
        verification_uri: `${origin}/device`,
        verification_uri_complete: `${origin}/device?user_code=${userCode}`,
        expires_in: deviceCodeSeconds,
        interval: pollSeconds,
      });
    });

  const giveTokens = (form: URLSearchParams): Respond => {
    switch (form.get("grant_type")) {
      case DEVICE_GRANT:
        return responding("pollDeviceSignIn", pollSchema, form, async (input, apply, fault) =>
          tokenReply(await apply(() => devices.poll(input.device_code, input.client_id, fault))),
        );
      case "authorization_code":
        return responding("redeemCode", codeSchema, form, async (input, apply) =>
          tokenReply(await apply(() => browsers.redeem(input))),
        );
      case "refresh_token":
        return responding("renewTokens", renewalSchema, form, async (input, apply) =>
          tokenReply(await apply(() => grants.renew(input.refresh_token, input.client_id))),
        );
      case null:
      case "":
        return async () => refusal("invalid_request", "grant_type is missing");
      default:
        return async () => UNSUPPORTED_GRANT;
    }
  };

  const revokeToken = (form: URLSearchParams): Respond =>
    responding("revokeToken", revocationSchema, form, async (input, apply) => {
      const revoked = await apply(() => grants.revoke(input.token, input.client_id));
      return revoked.ok ? unstored(200, {}) : refusal(revoked.error, revoked.description);
    });

  const pageRoute = (
    method: string | undefined,
    link: SignInLink,
    form: URLSearchParams,
  ): Respond | null => {
    const reply =
      method === "GET" ? person.open(link) : method === "POST" ? person.submit(link, form) : null;
    return reply === null ? null : async () => reply;
  };

  return {
    match: ({ method, headers, body, ...link }) => {
      const { pathname, origin } = link;
      const form = formOf(headers["content-type"], body);
      switch (`${method ?? ""} ${pathname}`) {
        case "GET /.well-known/oauth-authorization-server":
          return () => faults.answer("getMetadata", async (_, fault) => metadata(origin, fault));
        case "POST /device_authorization":
          return startDeviceSignIn(form, origin);
        case "POST /token":
          return giveTokens(form);
        case "POST /revoke":
          return revokeToken(form);
        default:
          return pageRoute(method, link, form);
      }
    },
    accountOf: grants.accountOf,
    decide: person.decide,
    renewals: grants.renewals,
    revocations: grants.revocations,
  };
}

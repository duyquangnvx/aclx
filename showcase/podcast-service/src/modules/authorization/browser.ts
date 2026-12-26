import { createHash } from "node:crypto";

import { z } from "zod";

import type { SignInFaultKind } from "../faults/faults.ts";
import type { Decision } from "./device.ts";
import { type Granted, type Grants, secondsFromNow, secret } from "./grants.ts";
import { ANOTHER_ISSUER, readParameters } from "./protocol.ts";

const LOOPBACK_HOSTS = ["127.0.0.1", "[::1]"];
const S256_CHALLENGE = /^[\w-]{43}$/u;

const requestSchema = z.object({
  code_challenge: z.string().regex(S256_CHALLENGE),
  code_challenge_method: z.literal("S256"),
});

/** The request for a code that a sign-in link holds in its query. A null issuer leaves `iss` out of the answer. */
export interface CodeRequest {
  readonly query: URLSearchParams;
  readonly issuer: string | null;
}

/** What a link leads to: a question to the person, an address the browser goes on to, or neither. */
export type Opened =
  | { readonly kind: "asks"; readonly clientId: string }
  | { readonly kind: "goes-back"; readonly address: string }
  | { readonly kind: "refused"; readonly reason: string };

/** The request that exchanges a code for tokens. */
export const codeSchema = z.object({
  client_id: z.string(),
  code: z.string(),
  redirect_uri: z.string(),
  code_verifier: z.string(),
});

/** `decide` returns the address the browser goes on to. Decide only what `open` asks about. */
export interface BrowserSignIns {
  readonly open: (request: CodeRequest) => Opened;
  readonly decide: (
    request: CodeRequest,
    decision: Decision,
    fault: SignInFaultKind | null,
  ) => string;
  readonly redeem: (use: z.infer<typeof codeSchema>) => Granted;
}

interface Code {
  readonly account: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly expiresAt: number;
  readonly grantId: string | null;
}

function refused(description: string): Granted {
  return { ok: false, error: "invalid_grant", description };
}

function isLoopbackRedirect(address: string): boolean {
  if (!URL.canParse(address) || address.includes("#")) return false;
  const { protocol, hostname, username, password } = new URL(address);
  return (
    protocol === "http:" && LOOPBACK_HOSTS.includes(hostname) && username === "" && password === ""
  );
}

function goingBack(
  { query, issuer }: CodeRequest,
  result: Readonly<Record<string, string>>,
): string {
  const address = new URL(query.get("redirect_uri") ?? "");
  const state = query.get("state") ?? "";
  const parameters = {
    ...result,
    ...(state === "" ? {} : { state }),
    ...(issuer === null ? {} : { iss: issuer }),
  };
  for (const [name, value] of Object.entries(parameters)) address.searchParams.append(name, value);
  return address.href;
}

function open(request: CodeRequest): Opened {
  const { query } = request;
  const [redirectUri = "", ...otherRedirects] = query.getAll("redirect_uri");
  if (!isLoopbackRedirect(redirectUri) || otherRedirects.length > 0) {
    return {
      kind: "refused",
      reason: "The redirect_uri must be one http address on 127.0.0.1 or [::1], on any port.",
    };
  }
  const [clientId = "", ...otherClients] = query.getAll("client_id");
  if (clientId === "" || otherClients.length > 0) {
    return { kind: "refused", reason: "The link must name one client_id." };
  }
  const failed = (error: string, description: string): Opened => ({
    kind: "goes-back",
    address: goingBack(request, { error, error_description: description }),
  });
  const input = readParameters(requestSchema, query);
  if (!input.ok) return failed("invalid_request", input.reason);
  return query.get("response_type") === "code"
    ? { kind: "asks", clientId }
    : failed("unsupported_response_type", "The only response_type is code.");
}

function issuerAfterFault(issuer: string | null, fault: SignInFaultKind | null): string | null {
  if (fault === "omit-iss") return null;
  return fault === "send-wrong-iss" ? ANOTHER_ISSUER : issuer;
}

export function createBrowserSignIns(
  grants: Grants,
  authorizationCodeSeconds: number,
): BrowserSignIns {
  const codes = new Map<string, Code>();

  return {
    open,
    decide: ({ query, issuer }, decision, fault) => {
      const request = { query, issuer: issuerAfterFault(issuer, fault) };
      if (decision.kind === "denied" || fault === "deny-sign-in") {
        return goingBack(request, {
          error: "access_denied",
          error_description: "The person denied the sign-in.",
        });
      }
      const code = secret();
      codes.set(code, {
        account: decision.account,
        clientId: query.get("client_id") ?? "",
        redirectUri: query.get("redirect_uri") ?? "",
        challenge: query.get("code_challenge") ?? "",
        expiresAt: secondsFromNow(fault === "expire-sign-in" ? 0 : authorizationCodeSeconds),
        grantId: null,
      });
      return goingBack(request, { code });
    },
    redeem: ({ code, redirect_uri: redirectUri, code_verifier: verifier, client_id: clientId }) => {
      const given = codes.get(code);
      if (given?.clientId !== clientId) return refused("The code is unknown or another client's.");
      if (given.grantId !== null) {
        grants.end(given.grantId);
        return refused("The code was used before, so what it gave has ended.");
      }
      if (Date.now() >= given.expiresAt) return refused("The code has expired.");
      if (given.redirectUri !== redirectUri) return refused("The redirect_uri is another one.");
      if (createHash("sha256").update(verifier).digest("base64url") !== given.challenge) {
        return refused("The code_verifier does not match the code_challenge.");
      }
      const { id, tokens } = grants.open(given.account, clientId);
      codes.set(code, { ...given, grantId: id });
      return { ok: true, tokens };
    },
  };
}

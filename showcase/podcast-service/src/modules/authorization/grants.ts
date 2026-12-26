import { randomBytes } from "node:crypto";

const SECRET_BYTES = 32;
const MS_PER_SECOND = 1000;

/** The seconds each access token lives, in the order they are issued; the last value goes on for the rest. */
export type AccessTokenSeconds = readonly [number, ...number[]];

interface Tokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
}

interface Refused {
  readonly ok: false;
  readonly error: string;
  readonly description: string;
}

/** The answer to a request for tokens, with an OAuth error code when there are none. */
export type Granted = { readonly ok: true; readonly tokens: Tokens } | Refused;

interface Grant {
  readonly account: string;
  readonly clientId: string;
}

interface OpenedGrant {
  readonly id: string;
  readonly tokens: Tokens;
}

/** What people approved. Every token that came from a grant ends with it. */
export interface Grants {
  readonly open: (account: string, clientId: string) => OpenedGrant;
  readonly renew: (refreshToken: string, clientId: string) => Granted;
  readonly revoke: (token: string, clientId: string) => { readonly ok: true } | Refused;
  readonly end: (grantId: string) => void;
  readonly accountOf: (accessToken: string) => string | null;
  readonly renewals: () => number;
  readonly revocations: () => number;
}

interface AccessToken {
  readonly grantId: string;
  readonly expiresAt: number;
}

interface RefreshToken {
  readonly grantId: string;
  readonly used: boolean;
}

function refused(description: string): Refused {
  return { ok: false, error: "invalid_grant", description };
}

const ENDED = refused("The refresh token is unknown or its sign-in has ended.");
const REUSED = refused("The refresh token was used before, so its sign-in has ended.");
const NOT_YOURS = refused("The token belongs to another client.");

export function secret(): string {
  return randomBytes(SECRET_BYTES).toString("base64url");
}

export function secondsFromNow(seconds: number): number {
  return Date.now() + seconds * MS_PER_SECOND;
}

export function createGrants(accessTokenSeconds: AccessTokenSeconds): Grants {
  const grants = new Map<string, Grant>();
  const accessTokens = new Map<string, AccessToken>();
  const refreshTokens = new Map<string, RefreshToken>();
  let renewals = 0;
  let revocations = 0;

  const issue = (grantId: string): Tokens => {
    const expiresIn =
      accessTokenSeconds[accessTokens.size] ?? accessTokenSeconds.at(-1) ?? accessTokenSeconds[0];
    const tokens = { accessToken: secret(), refreshToken: secret(), expiresIn };
    accessTokens.set(tokens.accessToken, { grantId, expiresAt: secondsFromNow(expiresIn) });
    refreshTokens.set(tokens.refreshToken, { grantId, used: false });
    return tokens;
  };

  return {
    open: (account, clientId) => {
      const id = secret();
      grants.set(id, { account, clientId });
      return { id, tokens: issue(id) };
    },
    renew: (refreshToken, clientId) => {
      const known = refreshTokens.get(refreshToken);
      const grant = grants.get(known?.grantId ?? "");
      if (known === undefined || grant === undefined) return ENDED;
      if (grant.clientId !== clientId) return NOT_YOURS;
      if (known.used) {
        grants.delete(known.grantId);
        return REUSED;
      }
      refreshTokens.set(refreshToken, { ...known, used: true });
      renewals += 1;
      return { ok: true, tokens: issue(known.grantId) };
    },
    revoke: (token, clientId) => {
      const { grantId } = refreshTokens.get(token) ?? accessTokens.get(token) ?? { grantId: "" };
      const grant = grants.get(grantId);
      if (grant === undefined) return { ok: true };
      if (grant.clientId !== clientId) return NOT_YOURS;
      grants.delete(grantId);
      revocations += 1;
      return { ok: true };
    },
    end: (grantId) => void grants.delete(grantId),
    accountOf: (accessToken) => {
      const token = accessTokens.get(accessToken);
      if (token === undefined || Date.now() >= token.expiresAt) return null;
      return grants.get(token.grantId)?.account ?? null;
    },
    renewals: () => renewals,
    revocations: () => revocations,
  };
}

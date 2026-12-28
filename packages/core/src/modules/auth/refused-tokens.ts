import type { SignInObstacle } from "../envelope/obstacle.ts";

type CausedRenewal = { readonly token: string; readonly failure: SignInObstacle | null };

/** The tokens that the service has refused in one Run. They may cause one renewal at most: `renewal` is null until that one is `sent`, and holds the token it was for and why it `failed`, if it did. */
export interface RefusedTokens {
  readonly renewal: CausedRenewal | null;
  add(token: string): void;
  has(token: string): boolean;
  sent(token: string): void;
  failed(token: string, failure: SignInObstacle): void;
}

export function noRefusedTokens(): RefusedTokens {
  const tokens = new Set<string>();
  let renewal: CausedRenewal | null = null;
  return {
    get renewal() {
      return renewal;
    },
    add: (token) => {
      tokens.add(token);
    },
    has: (token) => tokens.has(token),
    sent: (token) => {
      renewal = { token, failure: null };
    },
    failed: (token, failure) => {
      renewal = { token, failure };
    },
  };
}

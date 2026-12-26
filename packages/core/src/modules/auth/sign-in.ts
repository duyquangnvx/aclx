import type { Secrets } from "../binding/secrets.ts";
import type { AuthDeclaration } from "../definition/auth.ts";
import { type Refusal, Refused } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import type { SourcedSetting } from "../settings/settings.ts";
import { openSignIns } from "./sign-ins.ts";

/** The sign-in of one Run: `refusal` says why there is none, and `token`, for the app, then rejects with it. */
export type RunSignIn = {
  readonly refusal: Refusal | null;
  readonly token: () => Promise<string>;
};

export type SigningIn = {
  readonly cli: { readonly name: string; readonly auth: AuthDeclaration };
  readonly host: Host;
  readonly profile: string | null;
  readonly sourced: readonly SourcedSetting[];
  readonly secrets: Secrets;
};

function mayGoUnused<T>(ask: () => Promise<T>): () => Promise<T> {
  return () => {
    const asked = ask();
    asked.catch(() => {});
    return asked;
  };
}

/** Signs a Run in with the token in the CLI's variable or else with the Sign-in of its Profile; the framework then writes that token nowhere. */
export async function signIn(run: SigningIn): Promise<RunSignIn> {
  const { cli, host, profile, sourced, secrets } = run;
  const signIns = openSignIns(cli, host);
  secrets.note(host.env[signIns.variable]);
  const { access } = await signIns.standing(profile, sourced, cli.auth.server);
  if (access.ok) {
    secrets.note(access.token);
    return { refusal: null, token: async () => access.token };
  }
  const { refusal } = access;
  return {
    refusal,
    token: mayGoUnused(async () => {
      throw new Refused(refusal);
    }),
  };
}

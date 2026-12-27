import type { Shape } from "../binding/binding.ts";
import type { Secrets } from "../binding/secrets.ts";
import type { AuthDeclaration } from "../definition/auth.ts";
import type { Outlast } from "../definition/framework-command.ts";
import { type Refusal, Refused } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import type { SourcedSetting } from "../settings/settings.ts";
import { clockOf } from "./clock.ts";
import { type Access, openSignIns } from "./sign-ins.ts";

/** The sign-in of one Run. `check` says why there is none, and `token`, for the app, then rejects with it. Both renew a token that has expired or is about to, and calls at the same time renew it once. */
export type RunSignIn = {
  readonly check: () => Promise<Refusal | null>;
  readonly token: () => Promise<string>;
};

export type SigningIn = {
  readonly cli: { readonly name: string; readonly settings: Shape; readonly auth: AuthDeclaration };
  readonly host: Host;
  readonly profile: string | null;
  readonly sourced: readonly SourcedSetting[];
  readonly secrets: Secrets;
  readonly signal: AbortSignal;
  readonly outlast: Outlast;
};

function mayGoUnused<T>(ask: () => Promise<T>): () => Promise<T> {
  return () => {
    const asked = ask();
    asked.catch(() => {});
    return asked;
  };
}

async function rejectingOnceStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  const stop = (): void => {
    reject(signal.reason);
  };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([work, stopped]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** Signs a Run in with the token in the CLI's variable or else with the Sign-in of its Profile; the framework then writes that token nowhere. */
export function signIn(run: SigningIn): RunSignIn {
  const { cli, host, profile, sourced, secrets, signal, outlast } = run;
  const clock = clockOf(host);
  const signIns = openSignIns(cli, host, clock);
  secrets.note(host.env[signIns.variable]);
  let known: Access | null = null;
  let asked: Promise<Access> | null = null;

  const ask = async (): Promise<Access> => {
    try {
      known = await signIns.access({
        profile,
        sourced,
        server: cli.auth.server,
        secrets,
        signal,
        outlast,
      });
      if (known.kind === "live") secrets.note(known.token);
      return known;
    } finally {
      asked = null;
    }
  };

  const access = async (): Promise<Access> => {
    if (known?.kind === "live" && (known.renewAt === null || clock() < known.renewAt)) return known;
    asked ??= ask();
    return rejectingOnceStopped(asked, signal);
  };

  return {
    check: async () => {
      const found = await access();
      return found.kind === "refused" ? found.refusal : null;
    },
    token: mayGoUnused(async () => {
      const found = await access();
      if (found.kind === "refused") throw new Refused(found.refusal);
      return found.token;
    }),
  };
}

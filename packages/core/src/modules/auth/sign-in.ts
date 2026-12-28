import type { Shape } from "../binding/binding.ts";
import type { Secrets } from "../binding/secrets.ts";
import type { AuthDeclaration, GiveToken } from "../definition/auth.ts";
import type { Outlast } from "../definition/framework-command.ts";
import { Obstructed, type SignInObstacle } from "../envelope/obstacle.ts";
import type { Host } from "../host/host.ts";
import type { SourcedSetting } from "../settings/settings.ts";
import { clockOf } from "./clock.ts";
import { noRefusedTokens } from "./refused-tokens.ts";
import { type Access, openSignIns } from "./sign-ins.ts";

/** The sign-in of one Run. `check` says why there is none, and `token`, for the app, then rejects with it. Both renew a token that has expired or is about to, and calls at the same time renew it once. A token that the app names as refused is given to nobody any more. */
export type RunSignIn = {
  readonly check: () => Promise<SignInObstacle | null>;
  readonly token: GiveToken;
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

function mayGoUnused<A extends readonly unknown[], T>(
  ask: (...args: A) => Promise<T>,
): (...args: A) => Promise<T> {
  return (...args) => {
    const asked = ask(...args);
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
  const refusedTokens = noRefusedTokens();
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
        refusedTokens,
      });
      return known;
    } finally {
      asked = null;
    }
  };

  const isRefused = (found: Access): boolean =>
    found.kind === "live" && refusedTokens.has(found.token);

  const lasts = (found: Access): boolean =>
    found.kind === "live" && (found.renewAt === null || clock() < found.renewAt);

  const access = async (): Promise<Access> => {
    if (known !== null && lasts(known) && !isRefused(known)) return known;
    asked ??= ask();
    const found = await rejectingOnceStopped(asked, signal);
    return isRefused(found) ? access() : found;
  };

  return {
    check: async () => {
      const found = await access();
      return found.kind === "obstructed" ? found.obstacle : null;
    },
    token: mayGoUnused(async (options?: { readonly refused: string }) => {
      if (options !== undefined) refusedTokens.add(options.refused);
      const found = await access();
      if (found.kind === "obstructed") throw new Obstructed(found.obstacle);
      return found.token;
    }),
  };
}

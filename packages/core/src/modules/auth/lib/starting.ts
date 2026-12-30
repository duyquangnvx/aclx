import type { Secrets } from "../../secrets/secrets.ts";
import type { LoadedAuthOptions } from "../../definition/auth.ts";
import { type Attempt, failed, type Unusable } from "../../envelope/attempt.ts";
import type { Missing, Profiles } from "../../profiles/profiles.ts";
import type { Written } from "../../settings/settings.ts";
import { startBrowser } from "./browser.ts";
import type { Clock } from "./clock.ts";
import { startDevice } from "./device.ts";
import type { Held, SignIn, TurnProblem } from "./held.ts";
import { offerOf, type ProviderProblem } from "./provider.ts";
import { secretsOf, type Waiting } from "./waiting.ts";

/** The server that a sign-in is for, with what the app's module says about it. `toStore` is what the Profile lacks so that the next Run has that server too, or null when the Profile names it. */
export type Target = {
  readonly server: Written;
  readonly toStore: Readonly<Record<string, Written>> | null;
  readonly options: LoadedAuthOptions;
  readonly isForNewProfile: boolean;
};

type Signing = {
  readonly profile: string;
  readonly target: Target;
  readonly secrets: Secrets;
  readonly signal: AbortSignal;
};

type NotStarted = {
  readonly obstacle: ProviderProblem | TurnProblem | Missing;
  readonly outcome: "not_applied" | "partial";
};

/** What a person has to approve, and the server it is for. */
export type Started = Pick<Waiting, "server" | "approval">;

export type Starting = {
  start(
    run: Signing & { readonly method: Started["approval"]["method"] },
  ): Promise<Attempt<Started, NotStarted>>;
  store(run: Signing & { readonly token: string }): Promise<Attempt<SignIn, NotStarted>>;
};

type StartingMeans = { readonly held: Held; readonly profiles: Profiles; readonly clock: Clock };

function unchanged(obstacle: NotStarted["obstacle"]): Attempt<never, NotStarted> {
  return failed({ obstacle, outcome: "not_applied" });
}

function afterServer({ toStore }: Target, obstacle: Unusable): Attempt<never, NotStarted> {
  return failed({ obstacle, outcome: toStore === null ? "not_applied" : "partial" });
}

/** Makes the `start` and the `store` of the Sign-ins that are `held`. */
export function starting({ held, profiles, clock }: StartingMeans): Starting {
  const holdServer = async (profile: string, { toStore }: Target): Promise<Attempt<unknown>> =>
    toStore === null ? { ok: true, value: null } : profiles.change(profile, toStore);

  const deleted = async (
    profile: string,
    { isForNewProfile }: Target,
  ): Promise<Missing | Unusable | null> => (isForNewProfile ? null : profiles.missing(profile));

  return {
    start: async ({ profile, target, method, secrets, signal }) =>
      held.inTurn({ profile, signal, without: unchanged }, async (turn) => {
        const gone = await deleted(profile, target);
        if (gone !== null) return unchanged(gone);
        const { server, options } = target;
        const found = await held.waits(profile, secrets);
        if (!found.ok) return unchanged(found.problem);
        if (found.value !== null && found.value.end === null && found.value.code === null) {
          const { waiting } = found.value;
          const spent = await held.cameFrom(profile, waiting.id, secrets);
          if (!spent.ok) return unchanged(spent.problem);
          const isSame =
            waiting.server === server &&
            waiting.provider.clientId === options.clientId &&
            waiting.approval.method === method;
          if (isSame && spent.value === null) return { ok: true, value: waiting };
        }
        const offer = await offerOf(options, signal);
        if (!offer.ok) return unchanged(offer.problem);
        const begun =
          method === "browser"
            ? await startBrowser(offer.value, clock)
            : await startDevice(offer.value, clock, signal);
        if (!begun.ok) return unchanged(begun.problem);
        const { value: approval } = begun;
        for (const secret of secretsOf(approval)) secrets.note(secret);
        const holds = await holdServer(profile, target);
        if (!holds.ok) return unchanged(holds.problem);
        const waiting = { server, provider: offer.value.provider, approval };
        const kept = await turn.waiting.start(waiting);
        return kept.ok ? { ok: true, value: waiting } : afterServer(target, kept.problem);
      }),
    store: async ({ profile, target, token, secrets, signal }) =>
      held.inTurn({ profile, signal, without: unchanged }, async (turn) => {
        const gone = await deleted(profile, target);
        if (gone !== null) return unchanged(gone);
        const holds = await holdServer(profile, target);
        if (!holds.ok) return unchanged(holds.problem);
        const signIn = { server: target.server, token, account: null, grant: null };
        const kept = await turn.keep(signIn, secrets);
        if (!kept.ok) return afterServer(target, kept.problem);
        const stopped = await turn.waiting.forget();
        return stopped.ok
          ? { ok: true, value: signIn }
          : failed({ obstacle: stopped.problem, outcome: "partial" });
      }),
  };
}

import type { Shape } from "../binding/binding.ts";
import type { Account, AuthDeclaration } from "../definition/auth.ts";
import { type Attempt, failed } from "../envelope/attempt.ts";
import type { Host } from "../host/host.ts";
import { type Missing, openProfiles } from "../profiles/profiles.ts";
import type { Naming } from "../profiles/projects.ts";
import { clockOf } from "./lib/clock.ts";
import { type Finish, finishing } from "./lib/finishing.ts";
import {
  type Ending,
  openHeld,
  partlySignedOut,
  type SignIn,
  type SignInFacts,
  type TurnProblem,
  unchanged,
  type Unfinished,
} from "./lib/held.ts";
import { remedied } from "./remedy.ts";
import { type RunSignIn, runSignIns, type SigningRun } from "./lib/run-sign-in.ts";
import { type Asked, openStandings, type Standing } from "./lib/standing.ts";
import { type Starting, starting } from "./lib/starting.ts";

export type { Ended } from "./lib/finishing.ts";
export type { SignIn } from "./lib/held.ts";
export type { Started, Target } from "./lib/starting.ts";
export type { End } from "./lib/waiting.ts";

type Shown = Pick<Standing, "source" | "facts"> & {
  readonly problem: string | null;
};

/**
 * The Sign-ins and the Waiting sign-ins of a CLI's Profiles, by the rules in `docs/adr/0022`. Whatever changes something
 * first waits until no other process changes what the Profile holds, or the signal is aborted. `signOut` and
 * `deleteProfile` ask the server only once the Sign-in is gone from this machine, and pass to `report` that it did not
 * confirm the end.
 */
export interface SignIns extends Starting {
  readonly variable: string;
  shown(asked: Asked): Promise<Shown>;
  forRun(run: SigningRun): RunSignIn;
  readonly finish: Finish;
  name(
    profile: string,
    signIn: SignIn,
    account: Account,
    signal: AbortSignal,
  ): Promise<Attempt<null, TurnProblem>>;
  signOut(run: Leaving): Promise<Attempt<{ readonly removed: boolean }, Unfinished<TurnProblem>>>;
  deleteProfile(run: Leaving): Promise<Attempt<Naming, Unfinished<TurnProblem | Missing>>>;
  facts(profile: string): Promise<Attempt<SignInFacts | null>>;
}

type Leaving = Ending & { readonly profile: string };

type SigningCli = {
  readonly name: string;
  readonly settings: Shape;
  readonly auth: Pick<AuthDeclaration, "methods" | "server">;
};

/** Opens the Sign-ins of the CLI without touching the disk. */
export function openSignIns({ name: cliName, settings, auth }: SigningCli, host: Host): SignIns {
  const { env } = host;
  const clock = clockOf(host);
  const held = openHeld(cliName, host, clock);
  const standings = openStandings({ cliName, auth, env, held, clock });
  const { variable } = standings;
  const signRunIn = runSignIns({ held, standings, clock });
  const profiles = openProfiles({ name: cliName, settings }, host);

  return {
    ...starting({ held, profiles, clock }),
    variable,
    shown: async (asked) => {
      const { source, facts, allowed } = await standings.of(asked);
      const now = allowed.kind === "stored" ? standings.lasting(allowed) : allowed;
      if (now.kind !== "obstructed") return { source, facts, problem: null };
      const { code, message: problem } = now.obstacle;
      if (code !== "AUTH_REQUIRED") return { source, facts, problem };
      const inUse = source === "variable" ? variable : null;
      const unsigned = { problem, profile: asked.profile, variable: inUse, takesCommand: false };
      return { source, facts, problem: remedied({ name: cliName, auth }, unsigned).message };
    },
    forRun: (run) => {
      run.secrets.note(env[variable]);
      return signRunIn(run);
    },
    facts: async (profile) => held.facts(profile),
    finish: finishing({ cliName, held, clock }),
    name: async (profile, signIn, account, signal) =>
      held.inTurn({ profile, signal, without: failed }, async (turn) => turn.name(signIn, account)),
    signOut: async (run) =>
      held.inTurn({ ...run, without: unchanged }, async (turn) => {
        const forgotten = await turn.forget(run);
        return forgotten.ok ? { ok: true, value: { removed: forgotten.value.signIn } } : forgotten;
      }),
    deleteProfile: async (run) => {
      const { profile } = run;
      const missing = await profiles.missing(profile);
      if (missing !== null) return unchanged(missing);
      return held.inTurn({ ...run, without: unchanged }, async (turn) => {
        const forgotten = await turn.forget(run);
        if (!forgotten.ok) return forgotten;
        const removed = await profiles.remove(profile);
        if (removed.ok) return removed;
        const { signIn, waiting } = forgotten.value;
        return signIn || waiting ? partlySignedOut(removed.problem) : unchanged(removed.problem);
      });
    },
  };
}

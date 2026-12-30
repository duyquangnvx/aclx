import type { Shape } from "../binding/binding.ts";
import type { Account, AuthDeclaration } from "../definition/auth.ts";
import { type Attempt, failed } from "../envelope/attempt.ts";
import type { SignInObstacle } from "../envelope/obstacle.ts";
import type { Host } from "../host/host.ts";
import { openProfiles } from "../profiles/profiles.ts";
import { clockOf } from "./clock.ts";
import { type Finish, finishing } from "./finishing.ts";
import {
  type Forgotten,
  openHeld,
  type SignIn,
  type SignInFacts,
  type TurnProblem,
} from "./held.ts";
import { type RunSignIn, runSignIns, type SigningRun } from "./run-sign-in.ts";
import { type Asked, openStandings, type Standings } from "./standing.ts";
import { type Starting, starting } from "./starting.ts";

export type { Ended } from "./finishing.ts";
export type { SignIn, TurnProblem } from "./held.ts";
export type { Started, Target } from "./starting.ts";
export type { End } from "./waiting.ts";

type Shown = Pick<Awaited<ReturnType<Standings["of"]>>, "source" | "facts"> & {
  readonly obstacle: SignInObstacle | null;
};

/**
 * The Sign-ins and the Waiting sign-ins of a CLI's Profiles, by the rules in `docs/adr/0022`. Whatever changes something
 * first waits until no other process changes what the Profile holds, or the signal is aborted, and what `end` runs as
 * `last` comes before anyone else can sign the Profile in.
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
  end<T>(
    profile: string,
    signal: AbortSignal,
    last: (ended: Forgotten) => Promise<Attempt<T>>,
  ): Promise<Attempt<T, TurnProblem>>;
  facts(profile: string): Promise<Attempt<SignInFacts | null>>;
}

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

  return {
    ...starting({ held, profiles: openProfiles({ name: cliName, settings }, host), clock }),
    variable,
    shown: async (asked) => {
      const { source, facts, allowed } = await standings.of(asked);
      const now = allowed.kind === "stored" ? standings.lasting(allowed) : allowed;
      return { source, facts, obstacle: now.kind === "obstructed" ? now.obstacle : null };
    },
    forRun: (run) => {
      run.secrets.note(env[variable]);
      return signRunIn(run);
    },
    facts: async (profile) => held.facts(profile),
    finish: finishing({ cliName, held, clock }),
    name: async (profile, signIn, account, signal) =>
      held.inTurn({ profile, signal, without: failed }, async (turn) => turn.name(signIn, account)),
    end: async (profile, signal, last) =>
      held.inTurn({ profile, signal, without: failed }, async (turn) => {
        const forgotten = await turn.forget(signal);
        return forgotten.ok ? last(forgotten.value) : forgotten;
      }),
  };
}

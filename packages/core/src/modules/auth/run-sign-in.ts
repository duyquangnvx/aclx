import type { Secrets } from "../binding/secrets.ts";
import type { GiveToken } from "../definition/auth.ts";
import type { Outlast } from "../definition/framework-command.ts";
import { needsPerson } from "../envelope/attempt.ts";
import { Obstructed as NoToken, type SignInObstacle } from "../envelope/obstacle.ts";
import type { Clock } from "./clock.ts";
import type { Held, Turn, TurnProblem } from "./held.ts";
import {
  askForTokens,
  type OAuthError,
  type Provider,
  rejected,
  type TokenAnswer,
  type Tokens,
} from "./provider.ts";
import { howToReplace } from "./remedy.ts";
import {
  type Asked,
  type Due,
  type Live,
  type Obstructed,
  obstructed,
  type Renewable,
  renewalOf,
  type Standings,
  type Stored,
} from "./standing.ts";

/** The sign-in of one Run: `check` says why there is none, and `token`, for the app, then rejects with it. Both renew a token that has expired or is about to, once for all calls at the same time, and give none that the app has named as refused. */
export type RunSignIn = {
  readonly check: () => Promise<SignInObstacle | null>;
  readonly token: GiveToken;
};

export type SigningRun = Asked & { readonly signal: AbortSignal; readonly outlast: Outlast };

type Access = Live | Obstructed;

type CausedRenewal = { readonly token: string; readonly failure: SignInObstacle | null };

const ENDED_BY_SERVER = "The server has ended the sign-in of";
const OTHER_CLIENT = "The server does not take the client any more that signed in";

const WHY_SIGN_IN_AGAIN: Readonly<Partial<Record<OAuthError, string>>> = {
  invalid_grant: ENDED_BY_SERVER,
  invalid_client: OTHER_CLIENT,
  unauthorized_client: OTHER_CLIENT,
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

async function keepRenewed(
  { grant, ...signIn }: Renewable,
  turn: Turn,
  { access: token, refresh, lifetime }: Tokens,
  secrets: Secrets,
): Promise<Access> {
  const renewed = { ...grant, refreshToken: refresh ?? grant.refreshToken, lifetime };
  const kept = await turn.keep({ ...signIn, token, grant: renewed }, secrets);
  if (!kept.ok) return obstructed(kept.problem);
  return { kind: "live", token, renewAt: lifetime?.renewAt ?? null };
}

type Means = { readonly held: Held; readonly standings: Standings; readonly clock: Clock };

/** Signs Runs in with the token in the CLI's variable, which is then written nowhere, or else with the Sign-in of the Profile. */
export function runSignIns({ held, standings, clock }: Means): (run: SigningRun) => RunSignIn {
  const { authRequired } = standings;

  const rejectedBy = (
    profile: string,
    provider: Provider,
    answer: Extract<TokenAnswer, { readonly kind: "refused" }>,
  ): Obstructed => {
    const why = answer.error === null ? undefined : WHY_SIGN_IN_AGAIN[answer.error];
    return obstructed(
      why === undefined
        ? rejected(provider.token, answer)
        : authRequired(`${why} the Profile '${profile}'`, profile),
    );
  };

  return (run) => {
    const { secrets, signal, outlast } = run;
    const refused = new Set<string>();
    let causedByRefusal: CausedRenewal | null = null;
    let known: Access | null = null;
    let asked: Promise<Access> | null = null;

    const insteadOfRefused = (stored: Stored): Due | Obstructed => {
      const { profile, signIn } = stored;
      const because = (why: string): Obstructed => {
        const problem = `The service has refused the token of the Profile '${profile}', ${why}`;
        return obstructed(authRequired(problem, profile));
      };
      if (signIn.grant === null) return because("and one that a person gave cannot be renewed");
      const due = renewalOf(stored);
      if (due === null) return because("and the server gave nothing to renew it with");
      if (causedByRefusal === null) return due;
      const { token, failure } = causedByRefusal;
      return token === signIn.token && failure !== null
        ? obstructed(failure)
        : because("also after a renewal");
    };

    const standing = async (): Promise<Access | Due> => {
      const { allowed } = await standings.of(run);
      switch (allowed.kind) {
        case "obstructed":
          return allowed;
        case "given": {
          const { token } = allowed;
          if (!refused.has(token)) return { kind: "live", token, renewAt: null };
          const problem = "The service has refused the token";
          const message = `${problem}. ${howToReplace(standings.variable)}`;
          return obstructed({ code: "AUTH_REQUIRED", problem, message, details: null });
        }
        case "stored":
          return refused.has(allowed.signIn.token)
            ? insteadOfRefused(allowed)
            : standings.lasting(allowed);
      }
    };

    const whileLive = (
      { token, grant: { lifetime } }: Renewable,
      obstacle: SignInObstacle,
    ): Access =>
      lifetime !== null && clock() < lifetime.expiresAt && !refused.has(token)
        ? { kind: "live", token, renewAt: lifetime.expiresAt }
        : obstructed(obstacle);

    const exchange = async ({ profile, signIn }: Due, turn: Turn): Promise<Access | Due> => {
      const { provider, refreshToken } = signIn.grant;
      const parameters = { grant_type: "refresh_token", refresh_token: refreshToken };
      const answer = await askForTokens(provider, parameters, clock);
      if (answer.kind === "unanswered") return whileLive(signIn, answer.problem);
      if (answer.kind === "granted") return keepRenewed(signIn, turn, answer.tokens, secrets);
      const { obstacle } = rejectedBy(profile, provider, answer);
      if (answer.error !== "invalid_grant") return whileLive(signIn, obstacle);
      const stored = await held.signIn(profile, secrets);
      const isStillStored = stored.ok && stored.value?.grant?.refreshToken === refreshToken;
      if (!isStillStored) return standing();
      const left = await turn.drop(signIn.grant);
      if (left.ok) return obstructed(obstacle);
      return obstructed(
        needsPerson(`${ENDED_BY_SERVER} the Profile '${profile}'. ${left.problem.message}`),
      );
    };

    const renew = async (due: Due, turn: Turn): Promise<Access | Due> => {
      const { signIn } = due;
      const writable = await turn.canKeep();
      if (!writable.ok) return whileLive(signIn, writable.problem);
      const { token } = signIn;
      if (!refused.has(token)) return exchange(due, turn);
      causedByRefusal = { token, failure: null };
      const now = await exchange(due, turn);
      if (now.kind === "obstructed") causedByRefusal = { token, failure: now.obstacle };
      return now;
    };

    const renewed = async ({ profile, signIn }: Due): Promise<Access> => {
      const without = (problem: TurnProblem): Access => whileLive(signIn, problem);
      return held.inTurn({ profile, signal, without }, async (turn) => {
        let now = await standing();
        while (now.kind === "due") {
          const due = now;
          now = await outlast(async () => renew(due, turn));
        }
        return now;
      });
    };

    const ask = async (): Promise<Access> => {
      try {
        const now = await standing();
        known = now.kind === "due" ? await renewed(now) : now;
        return known;
      } finally {
        asked = null;
      }
    };

    const isRefused = (found: Access): boolean => found.kind === "live" && refused.has(found.token);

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
        if (options !== undefined) refused.add(options.refused);
        const found = await access();
        if (found.kind === "obstructed") throw new NoToken(found.obstacle);
        return found.token;
      }),
    };
  };
}

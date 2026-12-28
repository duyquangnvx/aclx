import type { Shape } from "../binding/binding.ts";
import type { Secrets } from "../binding/secrets.ts";
import {
  type Account,
  type AuthDeclaration,
  type SIGN_IN_SOURCES,
  tokenVariable,
  waitsForPerson,
} from "../definition/auth.ts";
import type { Outlast } from "../definition/framework-command.ts";
import { type Attempt, failed, needsPerson, type Unusable } from "../envelope/attempt.ts";
import type { Obstacle } from "../envelope/obstacle.ts";
import type { Host } from "../host/host.ts";
import { openProfiles } from "../settings/profiles.ts";
import type { SourcedSetting, Written } from "../settings/settings.ts";
import { variableIn } from "../workspace/variable.ts";
import { type Clock, clockOf } from "./clock.ts";
import { type Finish, finishing } from "./finishing.ts";
import {
  type Forgotten,
  type Grant,
  openHeld,
  type SignIn,
  type SignInFacts,
  type Turn,
  type TurnProblem,
} from "./held.ts";
import {
  askForTokens,
  type OAuthError,
  type Provider,
  rejected,
  type TokenAnswer,
  type Tokens,
  unavailable,
} from "./provider.ts";
import type { RefusedTokens } from "./refused-tokens.ts";
import { howToGiveToken, howToReplace, loginCommand } from "./remedy.ts";
import { type Starting, starting } from "./starting.ts";
import { TOKEN_CHARACTERS, unencrypted } from "./tokens.ts";

export type { Ended } from "./finishing.ts";
export type { SignIn, TurnProblem } from "./held.ts";
export type { Started, Target } from "./starting.ts";
export type { End } from "./waiting.ts";

type Renewable = SignIn & {
  readonly grant: Grant & { readonly refreshToken: string };
};

type Due = { readonly kind: "due"; readonly profile: string; readonly signIn: Renewable };

type Obstructed = { readonly kind: "obstructed"; readonly obstacle: Obstacle };

/** The token that a Run may send, until it is better renewed at `renewAt`, or why there is none. */
export type Access =
  | { readonly kind: "live"; readonly token: string; readonly renewAt: number | null }
  | Obstructed;

type Standing = {
  readonly source: (typeof SIGN_IN_SOURCES)[number] | null;
  readonly facts: SignInFacts | null;
  readonly access: Access | Due;
};

type StandingOfRun = {
  readonly profile: string | null;
  readonly sourced: readonly SourcedSetting[];
  readonly server: string;
  readonly secrets: Secrets;
  readonly refusedTokens?: RefusedTokens;
};

type TokenOfRun = StandingOfRun & {
  readonly signal: AbortSignal;
  readonly outlast: Outlast;
  readonly refusedTokens: RefusedTokens;
};

/**
 * The Sign-ins and the Waiting sign-ins of a CLI's Profiles. Whatever changes something first waits until no other
 * process changes what the Profile holds, or the signal is aborted.
 *
 * - `standing`: a token goes only to the server it was kept for, which is the value of the Setting `server` among the
 *   `sourced` ones.
 * - `access`: the same, and it renews a token that has expired or is about to, once for all processes. A failure to do so
 *   counts only when the token has expired. One of the `refusedTokens` is never given, and is renewed too, but only once
 *   in a Run.
 * - `start`: gives the link that waits already, or a new one when that one is for another server, client or method, or
 *   cannot lead to a Sign-in any more. The server is asked first, so nothing has changed when it fails.
 * - `store`: replaces the Sign-in and the Waiting sign-in. Like `start`, it also stores the server in a Profile that lacks
 *   it, and the `outcome` of a problem is `partial` when something had changed before it. Both are `NOT_FOUND` when the
 *   Profile was deleted meanwhile.
 * - `finish`: any number of processes may call it at once, and it comes to the same when it is called again.
 * - `name`: does nothing when another Sign-in has replaced the given one.
 * - `end`: takes away the Sign-in and the Waiting sign-in, also from a file that cannot be read and when the server did
 *   not confirm the end, which is then the warning. `last` runs after that, before anyone else can sign the Profile in.
 */
export interface SignIns extends Starting {
  readonly variable: string;
  standing(run: StandingOfRun): Promise<Standing>;
  access(run: TokenOfRun): Promise<Access>;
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

const ENDED_BY_SERVER = "The server has ended the sign-in of";
const OTHER_CLIENT = "The server does not take the client any more that signed in";

const WHY_SIGN_IN_AGAIN: Readonly<Partial<Record<OAuthError, string>>> = {
  invalid_grant: ENDED_BY_SERVER,
  invalid_client: OTHER_CLIENT,
  unauthorized_client: OTHER_CLIENT,
};

/** The Setting that decides the server, out of those of a Run. */
export function serverIn(sourced: readonly SourcedSetting[], key: string): SourcedSetting {
  const server = sourced.find((setting) => setting.key === key);
  if (server === undefined) throw new TypeError(`Expected auth.server '${key}' to be a Setting`);
  return server;
}

/** Why a sign-in stops when the variable of its server names another one than the Profile. */
export function otherServerInVariable({ variable, value }: SourcedSetting, but: string): Unusable {
  return needsPerson(
    `${variable} is ${String(value)}, but ${but}. Ask the user to unset ${variable}, or to sign in to that server with a Profile of its own`,
  );
}

function obstructed(obstacle: Obstacle): Obstructed {
  return { kind: "obstructed", obstacle };
}

function unsafeServer({ value }: SourcedSetting): Obstacle | null {
  return value === null ? null : unencrypted(value);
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

type SigningCli = {
  readonly name: string;
  readonly settings: Shape;
  readonly auth: Pick<AuthDeclaration, "methods">;
};

/** Opens the Sign-ins of the CLI without touching the disk. */
export function openSignIns(
  { name: cliName, settings, auth }: SigningCli,
  host: Host,
  clock: Clock = clockOf(host),
): SignIns {
  const { env } = host;
  const held = openHeld(cliName, host, clock);
  const variable = tokenVariable(cliName);

  const authRequired = (problem: string, profile: string | null): Obstacle => {
    const command = loginCommand(cliName, profile);
    const howToSignIn = waitsForPerson(auth.methods)
      ? `Run '${command.command}' and show the user the link that it returns`
      : howToGiveToken(command);
    const orVariable =
      profile !== null
        ? ""
        : waitsForPerson(auth.methods)
          ? `, or ask them to set ${variable} for one call`
          : `, or to set ${variable} for one call`;
    const message = `${problem}. ${howToSignIn}${orVariable}`;
    return { code: "AUTH_REQUIRED", message, details: null, command };
  };

  const otherServer = (profile: string, kept: Written, server: SourcedSetting): Obstacle => {
    const { value, withoutVariable } = server;
    if (server.source === "variable" && value !== withoutVariable.value) {
      const but = `the Profile '${profile}' is signed in to ${String(kept)}, and its token goes to no other server`;
      return otherServerInVariable(server, but);
    }
    const now = value === null ? "not set" : String(value);
    return authRequired(
      `The Profile '${profile}' was signed in to ${String(kept)}, and its '${server.key}' is ${now} since then`,
      profile,
    );
  };

  const inVariable = (
    token: string,
    server: SourcedSetting,
    refusedTokens: RefusedTokens | undefined,
  ): Access => {
    if (!TOKEN_CHARACTERS.test(token)) {
      const message = `A sign-in is needed, and ${variable} holds a character that no access token has, such as a line break. Ask the user to set it to an access token`;
      return obstructed({ code: "AUTH_REQUIRED", message, details: null });
    }
    const unsafe = unsafeServer(server);
    if (unsafe !== null) return obstructed(unsafe);
    if (refusedTokens?.has(token) === true) {
      const message = `The service has refused the token. ${howToReplace(variable)}`;
      return obstructed({ code: "AUTH_REQUIRED", message, details: null });
    }
    return { kind: "live", token, renewAt: null };
  };

  const insteadOfRefused = (
    profile: string,
    signIn: SignIn,
    { renewal }: RefusedTokens,
  ): Standing["access"] => {
    const { token, grant } = signIn;
    const because = (why: string): Obstructed => {
      const problem = `The service has refused the token of the Profile '${profile}', ${why}`;
      return obstructed(authRequired(problem, profile));
    };
    if (grant === null) return because("and one that a person gave cannot be renewed");
    const { refreshToken } = grant;
    if (refreshToken === null) return because("and the server gave nothing to renew it with");
    if (renewal === null) {
      return { kind: "due", profile, signIn: { ...signIn, grant: { ...grant, refreshToken } } };
    }
    return renewal.token === token && renewal.failure !== null
      ? obstructed(renewal.failure)
      : because("also after a renewal");
  };

  const inProfile = (
    profile: string,
    signIn: SignIn,
    server: SourcedSetting,
    refusedTokens: RefusedTokens | undefined,
  ): Standing["access"] => {
    if (signIn.server !== server.value)
      return obstructed(otherServer(profile, signIn.server, server));
    const unsafe = unsafeServer(server);
    if (unsafe !== null) return obstructed(unsafe);
    const { token, grant } = signIn;
    if (refusedTokens?.has(token) === true) {
      return insteadOfRefused(profile, signIn, refusedTokens);
    }
    const { refreshToken = null, lifetime = null } = grant ?? {};
    if (grant === null || lifetime === null) return { kind: "live", token, renewAt: null };
    const { renewAt, expiresAt } = lifetime;
    if (clock() < renewAt) return { kind: "live", token, renewAt };
    if (refreshToken !== null) {
      const renewable = { ...signIn, grant: { ...grant, refreshToken } };
      return { kind: "due", profile, signIn: renewable };
    }
    if (clock() < expiresAt) return { kind: "live", token, renewAt: expiresAt };
    const problem = `The sign-in of the Profile '${profile}' has expired, and the server gave nothing to renew it with`;
    return obstructed(authRequired(problem, profile));
  };

  const standing: SignIns["standing"] = async (run) => {
    const { profile, sourced, server: key, secrets, refusedTokens } = run;
    const server = serverIn(sourced, key);
    const given = variableIn(env, variable);
    if (given !== undefined) {
      secrets.note(given);
      return { source: "variable", facts: null, access: inVariable(given, server, refusedTokens) };
    }
    const none = { source: null, facts: null };
    if (profile === null) {
      const obstacle = authRequired("A sign-in is needed, and there is none", null);
      return { ...none, access: obstructed(obstacle) };
    }
    const file = await held.signIn(profile, secrets);
    if (!file.ok) return { ...none, access: obstructed(file.problem) };
    if (file.value === null) {
      const problem = `A sign-in is needed, and the Profile '${profile}' has none`;
      return { ...none, access: obstructed(authRequired(problem, profile)) };
    }
    const { server: keptFor, account } = file.value;
    const facts = { server: keptFor, account };
    const access = inProfile(profile, file.value, server, refusedTokens);
    return { source: "profile", facts, access };
  };

  const refusedBy = (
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

  const whileLive = (
    { token, grant: { lifetime } }: Renewable,
    obstacle: Obstructed,
    { refusedTokens }: TokenOfRun,
  ): Access =>
    lifetime !== null && clock() < lifetime.expiresAt && !refusedTokens.has(token)
      ? { kind: "live", token, renewAt: lifetime.expiresAt }
      : obstacle;

  const exchange = async (
    { profile, signIn }: Due,
    turn: Turn,
    run: TokenOfRun,
  ): Promise<Standing["access"]> => {
    const { provider, refreshToken } = signIn.grant;
    const parameters = { grant_type: "refresh_token", refresh_token: refreshToken };
    const answer = await askForTokens(provider, parameters, clock);
    if (answer.kind === "unanswered") {
      return whileLive(signIn, obstructed(unavailable(provider.token, answer.cause)), run);
    }
    if (answer.kind === "granted") {
      return keepRenewed(signIn, turn, answer.tokens, run.secrets);
    }
    if (answer.error === "invalid_grant") {
      const stored = await held.signIn(profile, run.secrets);
      const isStillStored = stored.ok && stored.value?.grant?.refreshToken === refreshToken;
      if (!isStillStored) return (await standing(run)).access;
      const left = await turn.drop(signIn.grant);
      if (left.ok) return refusedBy(profile, provider, answer);
      return obstructed(
        needsPerson(`${ENDED_BY_SERVER} the Profile '${profile}'. ${left.problem.message}`),
      );
    }
    return whileLive(signIn, refusedBy(profile, provider, answer), run);
  };

  const renew = async (due: Due, turn: Turn, run: TokenOfRun): Promise<Standing["access"]> => {
    const { signIn } = due;
    const writable = await turn.canKeep();
    if (!writable.ok) return whileLive(signIn, obstructed(writable.problem), run);
    const { refusedTokens } = run;
    const { token } = signIn;
    if (!refusedTokens.has(token)) return exchange(due, turn, run);
    refusedTokens.sent(token);
    const now = await exchange(due, turn, run);
    if (now.kind === "obstructed") refusedTokens.failed(token, now.obstacle);
    return now;
  };

  return {
    ...starting({ held, profiles: openProfiles({ name: cliName, settings }, host), clock }),
    variable,
    standing,
    access: async (run) => {
      const { access } = await standing(run);
      if (access.kind !== "due") return access;
      const { profile, signIn } = access;
      const { signal } = run;
      const without = (problem: TurnProblem): Access => whileLive(signIn, obstructed(problem), run);
      return held.inTurn({ profile, signal, without }, async (turn) => {
        let { access: now } = await standing(run);
        while (now.kind === "due") {
          const due = now;
          now = await run.outlast(async () => renew(due, turn, run));
        }
        return now;
      });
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

import { bashLine, renderInput, type Shape } from "../binding/binding.ts";
import type { Secrets } from "../binding/secrets.ts";
import {
  type Account,
  type AuthDeclaration,
  type SIGN_IN_SOURCES,
  tokenVariable,
  waitsForPerson,
} from "../definition/auth.ts";
import type { Outlast } from "../definition/framework-command.ts";
import { type Attempt, needsPerson, type Unusable } from "../envelope/attempt.ts";
import type { SuggestedCommand } from "../envelope/catalog.ts";
import type { Refusal } from "../envelope/refusal.ts";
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
  type Lifetime,
  type OAuthError,
  type Provider,
  rejected,
  type TokenAnswer,
  type Tokens,
  unavailable,
} from "./provider.ts";
import { type Starting, starting } from "./starting.ts";
import { TOKEN_CHARACTERS, unencrypted } from "./tokens.ts";

export type { Ended } from "./finishing.ts";
export type { SignIn, TurnProblem } from "./held.ts";
export type { Started, Target } from "./starting.ts";
export type { End } from "./waiting.ts";

type Renewable = SignIn & {
  readonly grant: Grant & { readonly refreshToken: string; readonly lifetime: Lifetime };
};

type Due = { readonly kind: "due"; readonly profile: string; readonly signIn: Renewable };

type Refused = { readonly kind: "refused"; readonly refusal: Refusal };

/** The token that a Run may send, until it is better renewed at `renewAt`, or why there is none. */
export type Access =
  | { readonly kind: "live"; readonly token: string; readonly renewAt: number | null }
  | Refused;

type Standing = {
  readonly source: (typeof SIGN_IN_SOURCES)[number] | null;
  readonly facts: SignInFacts | null;
  readonly access: Access | Due;
};

type TokenOfRun = {
  readonly profile: string | null;
  readonly sourced: readonly SourcedSetting[];
  readonly server: string;
  readonly secrets: Secrets;
  readonly signal: AbortSignal;
  readonly outlast: Outlast;
};

/**
 * The Sign-ins and the Waiting sign-ins of a CLI's Profiles. A problem with a file names its path.
 *
 * - `standing` and `access`: a token goes only to the server it was kept for, which is the value of the Setting `server`
 *   among the `sourced` ones. `access` also renews a token that has expired or is about to, once for all processes, and
 *   a failure to do so counts only when it has expired.
 * - `start`: gives the link that waits for the person already, or a new one when that one is for another server, client or
 *   method, or cannot lead to a Sign-in any more. The server is asked first, so nothing has changed when it fails.
 * - `store`: keeps a token that a person gave, in place of the Sign-in and the Waiting sign-in before it.
 * - `finish`: waits for the person and stores the Sign-in, in one call. Any number of processes may make it at once, and
 *   it comes to the same when it is made again.
 * - `name`: stores whose account a Sign-in is, and does nothing when another one has replaced it.
 * - `end`: takes away the Sign-in and the Waiting sign-in, also from a file that cannot be read, after it has asked the
 *   server to end the tokens. When the server did not confirm that, the warning says so.
 *
 * `start` and `store` also store the server in a Profile that lacks it, and create the Profile when there is none. The
 * `outcome` of a problem is `partial` when something had changed before it.
 *
 * Whatever changes something first waits until no other process changes what the Profile holds, or the signal is aborted.
 */
export interface SignIns extends Starting {
  readonly variable: string;
  standing(
    profile: string | null,
    sourced: readonly SourcedSetting[],
    server: string,
  ): Promise<Standing>;
  access(run: TokenOfRun): Promise<Access>;
  readonly finish: Finish;
  name(
    profile: string,
    signIn: SignIn,
    account: Account,
    signal: AbortSignal,
  ): Promise<Attempt<null, TurnProblem>>;
  end(profile: string, signal: AbortSignal): Promise<Attempt<Forgotten, TurnProblem>>;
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

function refused(refusal: Refusal): Refused {
  return { kind: "refused", refusal };
}

function unsafeServer({ value }: SourcedSetting): Refusal | null {
  return value === null ? null : unencrypted(value);
}

function factsOf({ server, account }: SignIn): SignInFacts {
  return { server, account };
}

function loginCommand(cliName: string, profile: string | null): SuggestedCommand {
  const words = [cliName, "self", "auth", "login"];
  const rendered = renderInput({}, undefined, words, {}, profile === null ? {} : { profile });
  return { command: bashLine(rendered), argv: rendered.argv };
}

async function keepRenewed(
  { grant, ...signIn }: Renewable,
  turn: Turn,
  { access: token, refresh, lifetime }: Tokens,
  secrets: Secrets,
): Promise<Access> {
  const renewed = { ...grant, refreshToken: refresh ?? grant.refreshToken, lifetime };
  const kept = await turn.keep({ ...signIn, token, grant: renewed }, secrets);
  if (!kept.ok) return refused(kept.problem);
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

  const howToSignIn = (command: string): string =>
    waitsForPerson(auth.methods)
      ? `Run '${command}' and show the user the link that it returns`
      : `Ask the user to put an access token in a file and give its path to '${command} --token-file <path>'`;

  const authRequired = (problem: string, profile: string | null): Refusal => {
    const command = loginCommand(cliName, profile);
    const orVariable =
      profile !== null
        ? ""
        : waitsForPerson(auth.methods)
          ? `, or ask them to set ${variable} for one call`
          : `, or to set ${variable} for one call`;
    const message = `${problem}. ${howToSignIn(command.command)}${orVariable}`;
    return { code: "AUTH_REQUIRED", message, details: null, command };
  };

  const otherServer = (profile: string, kept: Written, server: SourcedSetting): Refusal => {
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

  const inVariable = (token: string, server: SourcedSetting): Access => {
    if (!TOKEN_CHARACTERS.test(token)) {
      const message = `A sign-in is needed, and ${variable} holds a character that no access token has, such as a line break. Ask the user to set it to an access token`;
      return refused({ code: "AUTH_REQUIRED", message, details: null });
    }
    const unsafe = unsafeServer(server);
    return unsafe === null ? { kind: "live", token, renewAt: null } : refused(unsafe);
  };

  const inProfile = (
    profile: string,
    signIn: SignIn,
    server: SourcedSetting,
  ): Standing["access"] => {
    if (signIn.server !== server.value) return refused(otherServer(profile, signIn.server, server));
    const unsafe = unsafeServer(server);
    if (unsafe !== null) return refused(unsafe);
    const { token, grant } = signIn;
    const { refreshToken = null, lifetime = null } = grant ?? {};
    if (grant === null || lifetime === null) return { kind: "live", token, renewAt: null };
    const { renewAt, expiresAt } = lifetime;
    if (clock() < renewAt) return { kind: "live", token, renewAt };
    if (refreshToken !== null) {
      const renewable = { ...signIn, grant: { ...grant, refreshToken, lifetime } };
      return { kind: "due", profile, signIn: renewable };
    }
    if (clock() < expiresAt) return { kind: "live", token, renewAt: expiresAt };
    const problem = `The sign-in of the Profile '${profile}' has expired, and the server gave nothing to renew it with`;
    return refused(authRequired(problem, profile));
  };

  const standing: SignIns["standing"] = async (profile, sourced, key) => {
    const server = serverIn(sourced, key);
    const given = variableIn(env, variable);
    if (given !== undefined) {
      return { source: "variable", facts: null, access: inVariable(given, server) };
    }
    const none = { source: null, facts: null };
    if (profile === null) {
      const refusal = authRequired("A sign-in is needed, and there is none", null);
      return { ...none, access: refused(refusal) };
    }
    const file = await held.signIn(profile);
    if (!file.ok) return { ...none, access: refused(file.problem) };
    if (file.value === null) {
      const problem = `A sign-in is needed, and the Profile '${profile}' has none`;
      return { ...none, access: refused(authRequired(problem, profile)) };
    }
    const facts = factsOf(file.value);
    return { source: "profile", facts, access: inProfile(profile, file.value, server) };
  };

  const refusedBy = (
    profile: string,
    provider: Provider,
    answer: Extract<TokenAnswer, { readonly kind: "refused" }>,
  ): Refused => {
    const why = answer.error === null ? undefined : WHY_SIGN_IN_AGAIN[answer.error];
    return refused(
      why === undefined
        ? rejected(provider.token, answer)
        : authRequired(`${why} the Profile '${profile}'`, profile),
    );
  };

  const whileLive = ({ token, grant: { lifetime } }: Renewable, refusal: Refused): Access =>
    clock() < lifetime.expiresAt ? { kind: "live", token, renewAt: lifetime.expiresAt } : refusal;

  const renew = async (
    { profile, signIn }: Due,
    turn: Turn,
    run: TokenOfRun,
  ): Promise<Standing["access"]> => {
    const writable = await turn.canKeep();
    if (!writable.ok) return whileLive(signIn, refused(writable.problem));
    const { provider, refreshToken } = signIn.grant;
    const parameters = { grant_type: "refresh_token", refresh_token: refreshToken };
    const answer = await askForTokens(provider, parameters, clock);
    if (answer.kind === "unanswered") {
      return whileLive(signIn, refused(unavailable(provider.token, answer.cause)));
    }
    if (answer.kind === "granted") {
      return keepRenewed(signIn, turn, answer.tokens, run.secrets);
    }
    if (answer.error === "invalid_grant") {
      const { access: now } = await standing(profile, run.sourced, run.server);
      if (now.kind !== "due" || now.signIn.grant.refreshToken !== refreshToken) return now;
      const left = await turn.drop(signIn.grant);
      if (left.ok) return refusedBy(profile, provider, answer);
      return refused(
        needsPerson(`${ENDED_BY_SERVER} the Profile '${profile}'. ${left.problem.message}`),
      );
    }
    return whileLive(signIn, refusedBy(profile, provider, answer));
  };

  return {
    ...starting({ held, profiles: openProfiles({ name: cliName, settings }, host), clock }),
    variable,
    standing,
    access: async (run) => {
      const { access } = await standing(run.profile, run.sourced, run.server);
      if (access.kind !== "due") return access;
      const taken = await held.turn(access.profile, run.signal);
      if (!taken.ok) return whileLive(access.signIn, refused(taken.problem));
      using turn = taken.value;
      let { access: now } = await standing(run.profile, run.sourced, run.server);
      while (now.kind === "due") {
        const due = now;
        now = await run.outlast(async () => renew(due, turn, run));
      }
      return now;
    },
    facts: async (profile) => {
      const file = await held.signIn(profile);
      if (!file.ok || file.value === null) return file;
      return { ok: true, value: factsOf(file.value) };
    },
    finish: finishing({ cliName, held, clock }),
    name: async (profile, signIn, account, signal) => {
      const taken = await held.turn(profile, signal);
      if (!taken.ok) return taken;
      using turn = taken.value;
      return await turn.name(signIn, account);
    },
    end: async (profile, signal) => {
      const taken = await held.turn(profile, signal);
      if (!taken.ok) return taken;
      using turn = taken.value;
      return await turn.forget(signal);
    },
  };
}

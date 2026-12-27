import { join } from "node:path";

import { z } from "zod";

import { bashLine, renderInput } from "../binding/binding.ts";
import type { Secrets } from "../binding/secrets.ts";
import {
  type Account,
  accountSchema,
  type AuthDeclaration,
  type SIGN_IN_SOURCES,
  tokenVariable,
  waitsForPerson,
} from "../definition/auth.ts";
import type { Outlast } from "../definition/framework-command.ts";
import { type Attempt, failed, needsPerson, type Unusable } from "../envelope/attempt.ts";
import type { SuggestedCommand } from "../envelope/catalog.ts";
import type { Warning } from "../envelope/envelope.ts";
import type { Refusal } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import { type SourcedSetting, type Written, writtenSchema } from "../settings/settings.ts";
import { openStore } from "../settings/store.ts";
import { appDirs } from "../workspace/dirs.ts";
import { variableIn } from "../workspace/variable.ts";
import { type Clock, clockOf } from "./clock.ts";
import {
  askForTokens,
  type Lifetime,
  lifetimeSchema,
  type OAuthError,
  type Provider,
  providerSchema,
  revoke,
  rejected,
  type TokenAnswer,
  type Tokens,
  unavailable,
} from "./provider.ts";
import { accessTokenSchema, TOKEN_CHARACTERS, unencrypted } from "./tokens.ts";
import { openTurns } from "./turns.ts";
import { openWaiting } from "./waiting.ts";

type SignInFacts = { readonly server: Written; readonly account: Account | null };

type Grant = {
  readonly from: string;
  readonly refreshToken: string | null;
  readonly lifetime: Lifetime | null;
  readonly provider: Provider;
};

export type SignIn = SignInFacts & { readonly token: string; readonly grant: Grant | null };

const fileSchema: z.ZodType<SignIn> = z.strictObject({
  server: writtenSchema,
  token: accessTokenSchema,
  account: accountSchema.nullable(),
  grant: z
    .strictObject({
      from: z.string(),
      refreshToken: accessTokenSchema.nullable(),
      lifetime: lifetimeSchema.nullable(),
      provider: providerSchema,
    })
    .nullable(),
});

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

/** Why a process cannot change a Sign-in: the lock cannot be written, or another process has it for too long. */
export type TurnProblem = Unusable | Extract<Refusal, { readonly code: "UNAVAILABLE" }>;

interface Turn extends Disposable {
  canKeep(): Promise<Attempt<null>>;
  keep(signIn: SignIn): Promise<Attempt<null>>;
  name(signIn: SignIn, account: Account): Promise<Attempt<null>>;
  forget(signal: AbortSignal): Promise<Attempt<Forgotten>>;
}

/**
 * The Sign-ins of a CLI's Profiles, each in a file of its own beside the Profile's, so that a change of the one never
 * undoes a change of the other. Only `standing` and `access` give a token out, and only for a Run with the server it
 * was kept for, which is the value of the Setting `server` among the `sourced` ones; `profile` is null for a Run
 * without one, and `variable` is where a token comes first from. Its `source` is null when neither the variable nor the Profile
 * has one. `account` is null when nobody could tell whose it is. `access` gives the token too, and renews one that has
 * expired or is about to, once for all processes; a failure to do so counts only when the token has expired. `cameFrom`
 * gives the Sign-in that a waiting sign-in led to, its token included, which only `identify` may get. A problem with a
 * file names its path. The `grant` of a Sign-in is what a server gave with the token, or null for a token that a person
 * gave: `from` is the id of the waiting sign-in, and `provider` takes the renewal with `refreshToken` and the
 * revocation.
 *
 * Only the process whose turn it is may change the Sign-in of a Profile. `turn` waits until no other process does, or
 * until the signal is aborted. Whoever has a turn passes it on by disposing it and must not ask for another one before
 * that. In a turn, `keep` replaces a Sign-in, but not a file it cannot read, and `canKeep` finds out before a token is
 * asked for that would then be lost. `name` adds the account to the Sign-in it is given, unless another one has
 * replaced that. `forget` takes away the Sign-in, a file that cannot be read and a sign-in that waits. It asks the
 * server to end the tokens before that, and gives a warning when the server did not.
 */
export interface SignIns {
  readonly variable: string;
  standing(
    profile: string | null,
    sourced: readonly SourcedSetting[],
    server: string,
  ): Promise<Standing>;
  access(run: TokenOfRun): Promise<Access>;
  facts(profile: string): Promise<Attempt<SignInFacts | null>>;
  cameFrom(profile: string, waiting: string): Promise<Attempt<SignIn | null>>;
  turn(profile: string, signal: AbortSignal): Promise<Attempt<Turn, TurnProblem>>;
}

type Forgotten = { readonly removed: boolean; readonly warning: Warning | null };

const NOT_REVOKED: Warning = {
  code: "REVOKE_FAILED",
  message:
    "The sign-in is removed here, but the server did not confirm that it ended it, so its tokens may still work",
};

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

function stillChanging(profile: string): TurnProblem {
  const message = `Another call still changes the sign-in of the Profile '${profile}'`;
  return { code: "UNAVAILABLE", message, details: { cause: "timeout" } };
}

function factsOf({ server, account }: SignIn): SignInFacts {
  return { server, account };
}

function isSame(one: SignIn, other: SignIn): boolean {
  return one.grant === null ? one.token === other.token : one.grant.from === other.grant?.from;
}

async function isEnded(signIn: SignIn | null, signal: AbortSignal): Promise<boolean> {
  if (signIn === null || signIn.grant === null) return true;
  const { provider, refreshToken: refresh } = signIn.grant;
  return revoke(provider, { access: signIn.token, refresh }, signal);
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
): Promise<Access> {
  const renewed = { ...grant, refreshToken: refresh ?? grant.refreshToken, lifetime };
  const kept = await turn.keep({ ...signIn, token, grant: renewed });
  if (!kept.ok) return refused(kept.problem);
  return { kind: "live", token, renewAt: lifetime?.renewAt ?? null };
}

type SigningCli = { readonly name: string; readonly auth: Pick<AuthDeclaration, "methods"> };

/** Opens the Sign-ins of the CLI without touching the disk. */
export function openSignIns(
  { name: cliName, auth }: SigningCli,
  host: Host,
  clock: Clock = clockOf(host),
): SignIns {
  const { env, cwd, home, platform } = host;
  const directory = appDirs({ cliName, env, cwd, home, platform }).config;
  const files = openStore(join(directory, "sign-ins"), "a Sign-in", fileSchema);
  const turns = openTurns(join(directory, "sign-in-turns"));
  const waiting = openWaiting(cliName, host);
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

  const turnOf = (profile: string, taken: Disposable): Turn => ({
    [Symbol.dispose]: () => {
      taken[Symbol.dispose]();
    },
    canKeep: async () => {
      const before = await files.read(profile);
      return before.ok ? files.writable(profile) : before;
    },
    keep: async (signIn) => {
      const before = await files.read(profile);
      return before.ok ? files.write(profile, signIn) : before;
    },
    name: async (signIn, account) => {
      const before = await files.read(profile);
      if (!before.ok) return before;
      const { value: stored } = before;
      return stored !== null && isSame(stored, signIn)
        ? files.write(profile, { ...stored, account })
        : { ok: true, value: null };
    },
    forget: async (signal) => {
      const stopped = await waiting.forget(profile);
      if (!stopped.ok) return stopped;
      const before = await files.read(profile);
      const ended = before.ok ? await isEnded(before.value, signal) : false;
      const removed = await files.remove(profile);
      if (!removed.ok) return removed;
      const warning = ended ? null : NOT_REVOKED;
      return { ok: true, value: { removed: removed.value, warning } };
    },
  });

  const takeTurn: SignIns["turn"] = async (profile, signal) => {
    const taken = await turns.take(profile, signal);
    if (taken.ok) return { ok: true, value: turnOf(profile, taken.value) };
    return failed(taken.problem === "busy" ? stillChanging(profile) : taken.problem);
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
    const file = await files.read(profile);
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

  const problemToRemove = async (profile: string, { grant }: Renewable) => {
    const waits = await waiting.find(profile);
    const isItsOwn = waits.ok && waits.value?.waiting.id === grant.from;
    const forgotten = isItsOwn ? await waiting.forget(profile) : waits;
    const removed = await files.remove(profile);
    if (!removed.ok) return removed.problem;
    return forgotten.ok ? null : forgotten.problem;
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
      run.secrets.note(answer.tokens.access);
      return keepRenewed(signIn, turn, answer.tokens);
    }
    if (answer.error === "invalid_grant") {
      const { access: now } = await standing(profile, run.sourced, run.server);
      if (now.kind !== "due" || now.signIn.grant.refreshToken !== refreshToken) return now;
      const left = await problemToRemove(profile, signIn);
      if (left === null) return refusedBy(profile, provider, answer);
      return refused(needsPerson(`${ENDED_BY_SERVER} the Profile '${profile}'. ${left.message}`));
    }
    return whileLive(signIn, refusedBy(profile, provider, answer));
  };

  return {
    variable,
    standing,
    access: async (run) => {
      const { access } = await standing(run.profile, run.sourced, run.server);
      if (access.kind !== "due") return access;
      const taken = await takeTurn(access.profile, run.signal);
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
      const file = await files.read(profile);
      if (!file.ok || file.value === null) return file;
      return { ok: true, value: factsOf(file.value) };
    },
    cameFrom: async (profile, id) => {
      const file = await files.read(profile);
      if (!file.ok) return file;
      return { ok: true, value: file.value?.grant?.from === id ? file.value : null };
    },
    turn: takeTurn,
  };
}

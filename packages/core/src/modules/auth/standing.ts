import type { Secrets } from "../binding/secrets.ts";
import {
  type AuthDeclaration,
  type SIGN_IN_SOURCES,
  tokenVariable,
  waitsForPerson,
} from "../definition/auth.ts";
import { needsPerson, type Unusable } from "../envelope/attempt.ts";
import type { SignInObstacle } from "../envelope/obstacle.ts";
import type { Host } from "../host/host.ts";
import type { SourcedSetting, Written } from "../settings/settings.ts";
import { variableIn } from "../workspace/variable.ts";
import type { Clock } from "./clock.ts";
import type { Grant, Held, SignIn, SignInFacts } from "./held.ts";
import { howToSignIn, loginCommand } from "./remedy.ts";
import { TOKEN_CHARACTERS, unencrypted } from "./tokens.ts";

export type Obstructed = { readonly kind: "obstructed"; readonly obstacle: SignInObstacle };

/** A token to send, until it is better renewed at `renewAt`. */
export type Live = {
  readonly kind: "live";
  readonly token: string;
  readonly renewAt: number | null;
};

export type Renewable = SignIn & {
  readonly grant: Grant & { readonly refreshToken: string };
};

export type Due = { readonly kind: "due"; readonly profile: string; readonly signIn: Renewable };

/** The Sign-in of a Profile whose token may go to the server, whether it has expired or not. */
export type Stored = {
  readonly kind: "stored";
  readonly profile: string;
  readonly signIn: SignIn;
};

type Given = { readonly kind: "given"; readonly token: string };

/** Whose token would go to which server; `sourced` are the Settings, one of which names the server. */
export type Asked = {
  readonly profile: string | null;
  readonly sourced: readonly SourcedSetting[];
  readonly secrets: Secrets;
};

type Standing = {
  readonly source: (typeof SIGN_IN_SOURCES)[number] | null;
  readonly facts: SignInFacts | null;
  readonly allowed: Given | Stored | Obstructed;
};

/** Decides about tokens without changing any. `of` gives a token only when it may go to the server that is asked for. */
export interface Standings {
  readonly variable: string;
  of(asked: Asked): Promise<Standing>;
  lasting(stored: Stored): Live | Due | Obstructed;
  readonly authRequired: (problem: string, profile: string | null) => SignInObstacle;
}

/** The Setting that decides the server, out of those of a Run. */
export function serverIn(sourced: readonly SourcedSetting[], key: string): SourcedSetting {
  const server = sourced.find((setting) => setting.key === key);
  if (server === undefined) throw new TypeError(`Expected auth.server '${key}' to be a Setting`);
  return server;
}

/** Whether the variable of the server names another one than there is without it. */
export function isOtherInVariable({ source, value, withoutVariable }: SourcedSetting): boolean {
  const { value: own } = withoutVariable;
  return source === "variable" && own !== null && own !== value;
}

/** Why a sign-in stops when the variable of its server names another one than the Profile. */
export function otherServerInVariable({ variable, value }: SourcedSetting, but: string): Unusable {
  return needsPerson(
    `${variable} is ${String(value)}, but ${but}. Ask the user to unset ${variable}, or to sign in to that server with a Profile of its own`,
  );
}

export function obstructed(obstacle: SignInObstacle): Obstructed {
  return { kind: "obstructed", obstacle };
}

/** The renewal that a Sign-in allows, or null when it holds nothing to renew it with. */
export function renewalOf({ profile, signIn }: Stored): Due | null {
  const { grant } = signIn;
  if (grant === null || grant.refreshToken === null) return null;
  const { refreshToken } = grant;
  return { kind: "due", profile, signIn: { ...signIn, grant: { ...grant, refreshToken } } };
}

function unsafeServer({ value }: SourcedSetting): SignInObstacle | null {
  return value === null ? null : unencrypted(value);
}

type Means = {
  readonly cliName: string;
  readonly auth: Pick<AuthDeclaration, "methods" | "server">;
  readonly env: Host["env"];
  readonly held: Held;
  readonly clock: Clock;
};

export function openStandings({ cliName, auth, env, held, clock }: Means): Standings {
  const variable = tokenVariable(cliName);

  const authRequired: Standings["authRequired"] = (problem, profile) => {
    const command = loginCommand(cliName, profile);
    const orVariable =
      profile !== null
        ? ""
        : waitsForPerson(auth.methods)
          ? `, or ask them to set ${variable} for one call`
          : `, or to set ${variable} for one call`;
    const message = `${problem}. ${howToSignIn(auth, command)}${orVariable}`;
    return { code: "AUTH_REQUIRED", problem, message, details: null, command };
  };

  const otherServer = (profile: string, kept: Written, server: SourcedSetting): SignInObstacle => {
    const { key, value, source, variable: named } = server;
    if (isOtherInVariable(server)) {
      const but = `the Profile '${profile}' is signed in to ${String(kept)}, and its token goes to no other server`;
      return otherServerInVariable(server, but);
    }
    const before = `The Profile '${profile}' was signed in to ${String(kept)}`;
    if (source === "variable" && server.withoutVariable.value === null) {
      const problem = `${before} and has no '${key}' any more, and ${named} is ${String(value)}`;
      return authRequired(problem, profile);
    }
    const now = value === null ? "not set" : String(value);
    return authRequired(`${before}, and its '${key}' is ${now} since then`, profile);
  };

  const inVariable = (token: string, server: SourcedSetting): Given | Obstructed => {
    if (!TOKEN_CHARACTERS.test(token)) {
      const problem = `A sign-in is needed, and ${variable} holds a character that no access token has, such as a line break`;
      const message = `${problem}. Ask the user to set it to an access token`;
      return obstructed({ code: "AUTH_REQUIRED", problem, message, details: null });
    }
    const unsafe = unsafeServer(server);
    return unsafe === null ? { kind: "given", token } : obstructed(unsafe);
  };

  const inProfile = (
    profile: string,
    signIn: SignIn,
    server: SourcedSetting,
  ): Stored | Obstructed => {
    if (signIn.server !== server.value) {
      return obstructed(otherServer(profile, signIn.server, server));
    }
    const unsafe = unsafeServer(server);
    return unsafe === null ? { kind: "stored", profile, signIn } : obstructed(unsafe);
  };

  return {
    variable,
    authRequired,
    of: async ({ profile, sourced, secrets }) => {
      const server = serverIn(sourced, auth.server);
      const given = variableIn(env, variable);
      if (given !== undefined) {
        secrets.note(given);
        return { source: "variable", facts: null, allowed: inVariable(given, server) };
      }
      const none = { source: null, facts: null };
      if (profile === null) {
        const obstacle = authRequired("A sign-in is needed, and there is none", null);
        return { ...none, allowed: obstructed(obstacle) };
      }
      const file = await held.signIn(profile, secrets);
      if (!file.ok) return { ...none, allowed: obstructed(file.problem) };
      if (file.value === null) {
        const problem = `A sign-in is needed, and the Profile '${profile}' has none`;
        return { ...none, allowed: obstructed(authRequired(problem, profile)) };
      }
      const { server: keptFor, account } = file.value;
      const facts = { server: keptFor, account };
      return { source: "profile", facts, allowed: inProfile(profile, file.value, server) };
    },
    lasting: (stored) => {
      const { profile, signIn } = stored;
      const { token, grant } = signIn;
      const lifetime = grant?.lifetime ?? null;
      if (lifetime === null) return { kind: "live", token, renewAt: null };
      const { renewAt, expiresAt } = lifetime;
      if (clock() < renewAt) return { kind: "live", token, renewAt };
      const due = renewalOf(stored);
      if (due !== null) return due;
      if (clock() < expiresAt) return { kind: "live", token, renewAt: expiresAt };
      const problem = `The sign-in of the Profile '${profile}' has expired, and the server gave nothing to renew it with`;
      return obstructed(authRequired(problem, profile));
    },
  };
}

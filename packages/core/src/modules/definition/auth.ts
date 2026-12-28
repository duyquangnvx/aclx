import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import type { SettingsOf } from "../settings/settings.ts";
import { cliVariable, variableIn } from "../workspace/variable.ts";

const SIGN_IN_METHODS = ["browser", "device", "token"] as const;

/** A way to sign in: with `browser`, a person opens a link on the machine that runs the CLI, with `device`, they open one on any device and compare a code, and with `token` they give the CLI an access token that they already have. */
export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

/** Where the token of a Run comes from: the variable `<BIN>_TOKEN`, or the Sign-in that its Profile holds. */
export const SIGN_IN_SOURCES = ["variable", "profile"] as const;

/** Whose Sign-in it is, as the app's service tells it. */
export type Account = { readonly id: string; readonly name: string };

export const accountSchema: z.ZodType<Account> = z.object({ id: z.string(), name: z.string() });

/** Gives the access token of a Run, and another one than `refused` when the service has refused that. */
export type GiveToken = (options?: { readonly refused: string }) => Promise<string>;

type Identify = {
  readonly identify?: (token: string, signal: AbortSignal) => Promise<Account> | Account;
};

type Needs<M extends SignInMethod, One extends SignInMethod, T> = [Extract<M, One>] extends [never]
  ? unknown
  : T;

/** The addresses at which an authorization server takes the requests that the sign-in methods `M` send, for a server without metadata. `revocation` is where signing out ends the tokens. */
export type AuthEndpoints<M extends SignInMethod> = {
  readonly token: string;
  readonly revocation?: string;
} & Needs<M, "browser", { readonly authorization: string }> &
  Needs<M, "device", { readonly deviceAuthorization: string }>;

type Server<M extends SignInMethod> =
  | { readonly issuer: string; readonly endpoints?: never }
  | { readonly endpoints: AuthEndpoints<M>; readonly issuer?: never };

type Client = {
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly scopes: readonly string[];
};

/** What the app tells about signing in with the methods `M`: `identify` asks the service whose access token it is, and every method but `token` needs the authorization server and how it knows this CLI. A `clientSecret` ships with the CLI, so it is not confidential. */
export type AuthOptions<M extends SignInMethod> = Identify &
  ([Exclude<M, "token">] extends [never] ? unknown : Client & Server<M>);

/** `AuthOptions` as the framework loads them, whatever the methods. */
export type LoadedAuthOptions = Identify &
  Partial<Client> & {
    readonly issuer?: string;
    readonly endpoints?: {
      readonly token: string;
      readonly revocation?: string;
      readonly authorization?: string;
      readonly deviceAuthorization?: string;
    };
  };

type LoadedOptions = {
  options(settings: Readonly<Record<string, unknown>>): LoadedAuthOptions;
}["options"];

type AuthModule = { readonly default: LoadedOptions };

/** What `defineCli({ auth })` declares: the app's commands need a sign-in to the server that the Setting `server` names. `methods` are the ways the CLI offers, and the module of `load` default-exports a function from the Settings to its `AuthOptions`. */
export type AuthDeclaration<M = AuthModule> = {
  readonly server: string;
  readonly methods: readonly [SignInMethod, ...SignInMethod[]];
  readonly load: () => Promise<M>;
};

const NEEDS_SETTINGS =
  "defineCli() expected settings beside auth: a sign-in is for the service that the Settings name";

type OtherSettings =
  "The auth module asks for other Settings than those defineCli({ settings }) declares";

type AsksFor<A> =
  A extends AuthDeclaration<{ readonly default: (settings: infer Asked) => unknown }>
    ? Asked
    : unknown;

type LacksWhatMethodsNeed =
  "The auth module does not return what auth.methods need; type its result as AuthOptions<...> with these methods";

type Gives<A> =
  A extends AuthDeclaration<{ readonly default: (...settings: never) => infer Given }>
    ? Given
    : never;

type ModuleProblem<S extends Shape, A extends AuthDeclaration> = [SettingsOf<S>] extends [
  AsksFor<A>,
]
  ? [AuthDeclaration] extends [A]
    ? never
    : [Gives<A>] extends [AuthOptions<A["methods"][number]>]
      ? never
      : LacksWhatMethodsNeed
  : OtherSettings;

type AuthProblem<S extends Shape, A extends AuthDeclaration> = [S] extends [never]
  ? typeof NEEDS_SETTINGS
  : A["server"] extends (string extends A["server"] ? string : keyof S)
    ? ModuleProblem<S, A>
    : `auth.server '${A["server"]}' is not a Setting of this CLI`;

/** Rejects `auth` on a CLI without Settings, a `server` that is none of them, and a module that asks for others or returns less than the methods need. */
export type AuthChecks<S extends Shape, A extends AuthDeclaration> = [A] extends [never]
  ? unknown
  : [AuthProblem<S, A>] extends [never]
    ? unknown
    : { readonly auth: AuthProblem<S, A> };

type Declared = {
  readonly settings?: Shape | undefined;
  readonly auth?: AuthDeclaration | undefined;
};

/** Throws when `auth` comes without `settings`, names a server that is none of them, or offers no known method. */
export function checkAuth({ settings, auth }: Declared): void {
  if (auth === undefined) return;
  if (settings === undefined) throw new TypeError(NEEDS_SETTINGS);
  const { server, methods } = auth;
  if (!Object.hasOwn(settings, server)) {
    throw new TypeError(`defineCli() auth.server '${server}' is not a Setting of this CLI`);
  }
  const given: readonly string[] = methods;
  const known: readonly string[] = SIGN_IN_METHODS;
  if (given.length === 0 || given.some((method) => !known.includes(method))) {
    throw new TypeError(
      `defineCli() expected auth.methods to list at least one of ${known.join(", ")}, got [${given.join(", ")}]`,
    );
  }
}

/** A method that waits for a person, so that signing in takes two calls: `self auth login` and `self auth finish`. */
export type WaitingMethod = Exclude<SignInMethod, "token">;

export function waitingMethods(methods: AuthDeclaration["methods"]): readonly WaitingMethod[] {
  return methods.filter((method) => method !== "token");
}

export function waitsForPerson(methods: AuthDeclaration["methods"]): boolean {
  return waitingMethods(methods).length > 0;
}

/** The variable that signs one Run in. */
export function tokenVariable(cliName: string): string {
  return cliVariable(cliName, "TOKEN");
}

/** The name of that variable while it holds a token, null otherwise and on a CLI without `auth`. */
export function tokenInUse(
  { name, auth }: { readonly name: string } & Declared,
  env: Readonly<Record<string, string | undefined>>,
): string | null {
  const variable = tokenVariable(name);
  return auth === undefined || variableIn(env, variable) === undefined ? null : variable;
}

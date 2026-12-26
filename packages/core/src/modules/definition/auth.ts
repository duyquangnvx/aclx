import type { Shape } from "../binding/binding.ts";
import type { SettingsOf } from "../settings/settings.ts";
import { cliVariable, variableIn } from "../workspace/variable.ts";

const SIGN_IN_METHODS = ["token"] as const;

/** A way to sign in: with `token`, a person gives the CLI an access token that they already have. */
export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

/** Where the token of a Run comes from: the variable `<BIN>_TOKEN`, or the Sign-in that its Profile holds. */
export const SIGN_IN_SOURCES = ["variable", "profile"] as const;

/** Whose Sign-in it is, as the app's service tells it. */
export type Account = { readonly id: string; readonly name: string };

/** What the app adds to signing in: `identify` asks the service whose access token it is. */
export type AuthOptions = {
  readonly identify?: (token: string, signal: AbortSignal) => Promise<Account> | Account;
};

type LoadedOptions = {
  options(settings: Readonly<Record<string, unknown>>): AuthOptions;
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

type AuthProblem<S extends Shape, A extends AuthDeclaration> = [S] extends [never]
  ? typeof NEEDS_SETTINGS
  : A["server"] extends (string extends A["server"] ? string : keyof S)
    ? [SettingsOf<S>] extends [AsksFor<A>]
      ? never
      : OtherSettings
    : `auth.server '${A["server"]}' is not a Setting of this CLI`;

/** Rejects `auth` on a CLI without Settings, a `server` that is none of them, and a module that asks for others. */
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

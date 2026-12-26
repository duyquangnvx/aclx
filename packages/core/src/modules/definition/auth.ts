import type { Shape } from "../binding/binding.ts";
import { cliVariable } from "../workspace/variable.ts";

/** What `defineCli({ auth })` declares: the app's commands need a sign-in. It takes no options. */
export type AuthDeclaration = { readonly [option: string]: never };

const NEEDS_SETTINGS =
  "defineCli() expected settings beside auth: a sign-in is for the service that the Settings name";

/** Rejects `auth` on a CLI that declares no Settings. */
export type AuthChecks<S extends Shape, A extends AuthDeclaration> = [A] extends [never]
  ? unknown
  : [S] extends [never]
    ? { readonly auth: typeof NEEDS_SETTINGS }
    : unknown;

/** Throws when `auth` comes without `settings`. */
export function checkAuth({
  settings,
  auth,
}: {
  readonly settings?: Shape | undefined;
  readonly auth?: AuthDeclaration | undefined;
}): void {
  if (auth !== undefined && settings === undefined) throw new TypeError(NEEDS_SETTINGS);
}

/** The variable that signs one Run in. */
export function tokenVariable(cliName: string): string {
  return cliVariable(cliName, "TOKEN");
}

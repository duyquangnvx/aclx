import type { Commands } from "../definition/define.ts";
import { SELF as RESERVED_ROOT } from "./self.ts";

const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/v;

type Chars<S extends string> = S extends `${infer C}${infer R}` ? C | Chars<R> : never;

type Lower = Chars<"abcdefghijklmnopqrstuvwxyz">;

type Digit = Chars<"0123456789">;

type KebabRest<S extends string> = S extends ""
  ? true
  : S extends `-${infer R}`
    ? R extends "" | `-${string}`
      ? false
      : KebabRest<R>
    : S extends `${infer C}${infer R}`
      ? C extends Lower | Digit
        ? KebabRest<R>
        : false
      : false;

type IsKebab<S extends string> = S extends `${infer C}${infer R}`
  ? C extends Lower
    ? KebabRest<R>
    : false
  : false;

type NameProblem<K extends string> = string extends K
  ? never
  : K extends typeof RESERVED_ROOT
    ? `Command name '${K}' is reserved for the framework's commands`
    : IsKebab<K> extends true
      ? never
      : `Command name '${K}' must be lower-case kebab`;

/** Rejects command names that are not lower-case kebab or that take the reserved root group. */
export type CommandNameChecks<C extends Commands> = {
  readonly commands: {
    readonly [
      K in keyof C & string as [NameProblem<K>] extends [never] ? never : K
    ]: NameProblem<K>;
  };
};

/** Throws on the first command name that breaks the naming rule of ADR 0007 and 0017. */
export function checkCommandNames(commands: Commands): void {
  for (const name of Object.keys(commands)) {
    if (name === RESERVED_ROOT) {
      throw new Error(`defineCli: command name '${name}' is reserved for the framework's commands`);
    }
    if (!KEBAB.test(name)) {
      throw new Error(`defineCli: command name '${name}' must be lower-case kebab`);
    }
  }
}

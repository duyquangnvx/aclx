import { type Commands, isGroup } from "./tree.ts";

/** The root group that holds the framework's own commands. */
export const SELF = "self";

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

type KebabProblem<K extends string> =
  IsKebab<K> extends true ? never : `Command name '${K}' must be lower-case kebab`;

type NameProblem<K extends string> = string extends K
  ? never
  : K extends typeof SELF
    ? `Command name '${K}' is reserved for the framework's commands`
    : KebabProblem<K>;

type GroupNameProblem<K extends string> = string extends K ? never : KebabProblem<K>;

/** Rejects root command names that are not lower-case kebab or that take the reserved root group. */
export type CommandNameChecks<C extends Commands> = {
  readonly commands: {
    readonly [
      K in keyof C & string as [NameProblem<K>] extends [never] ? never : K
    ]: NameProblem<K>;
  };
};

/** Rejects command names in a group that are not lower-case kebab. */
export type GroupNameChecks<C extends Commands> = {
  readonly commands: {
    readonly [
      K in keyof C & string as [GroupNameProblem<K>] extends [never] ? never : K
    ]: GroupNameProblem<K>;
  };
};

const VOWEL = /^[aeiou]/v;

function describeNode(node: unknown): string {
  const kind = node === null ? "null" : Array.isArray(node) ? "array" : typeof node;
  return `${VOWEL.test(kind) ? "an" : "a"} ${kind}`;
}

/** Throws on the first name or node of one level of the command tree that is not lower-case kebab, takes the reserved root group or is no command. */
export function checkCommandNames(commands: Commands, caller: "defineCli" | "defineGroup"): void {
  for (const [name, node] of Object.entries(commands)) {
    if (caller === "defineCli" && name === SELF) {
      throw new Error(`${caller}: command name '${name}' is reserved for the framework's commands`);
    }
    if (!KEBAB.test(name)) {
      throw new Error(`${caller}: command name '${name}' must be lower-case kebab`);
    }
    if (typeof node !== "function" && !isGroup(node)) {
      throw new TypeError(
        `${caller}: '${name}' must be a command loader or defineGroup(), got ${describeNode(node)}`,
      );
    }
  }
}

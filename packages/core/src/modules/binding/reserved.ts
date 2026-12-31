const RESERVED_NAMES = [
  "help",
  "schema",
  "context",
  "version",
  "input",
  "output",
  "value",
  "fields",
  "format",
  "limit",
  "cursor",
  "all",
  "timeout",
  "profile",
  "yes",
  "dry-run",
  "idempotency-key",
  "verbose",
  "debug",
] as const;

const RESERVED_PREFIX = "no-";

export const RESERVED_ALIAS = "h";

export const END_OF_FLAGS = "--";

export const ALIAS_LENGTH: number = "-x".length;

/** The arguments that can be flags: those before `--`. */
export function beforeEndOfFlags(argv: readonly string[]): readonly string[] {
  const end = argv.indexOf(END_OF_FLAGS);
  return end === -1 ? argv : argv.slice(0, end);
}

/** A flag token split at its first `=`, without the dashes. */
export type FlagToken = { readonly name: string; readonly inline: string | undefined };

/** Reads `--name` or `--name=value`; `null` for an alias, `-`, `--` and a plain argument. */
export function flagToken(token: string): FlagToken | null {
  if (!token.startsWith("--") || token === END_OF_FLAGS) return null;
  const equals = token.indexOf("=");
  return equals < 0
    ? { name: token.slice(2), inline: undefined }
    : { name: token.slice(2, equals), inline: token.slice(equals + 1) };
}

/** Whether a token is an alias such as `-x`, which takes no joined value and never bundles. */
export function isAlias(token: string): boolean {
  return token.length === ALIAS_LENGTH && token.startsWith("-") && token !== END_OF_FLAGS;
}

export type ReservedName = (typeof RESERVED_NAMES)[number];

export type ReservedFlag = ReservedName | `${typeof RESERVED_PREFIX}${string}`;

export function isReservedName(name: string): name is ReservedName {
  return (RESERVED_NAMES as readonly string[]).includes(name);
}

export function isNegated(name: string): boolean {
  return name.startsWith(RESERVED_PREFIX);
}

export function isReservedFlag(flag: string): flag is ReservedFlag {
  return isReservedName(flag) || isNegated(flag);
}

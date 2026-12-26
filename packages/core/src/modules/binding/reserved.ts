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

/** The arguments that can be flags: those before `--`. */
export function beforeEndOfFlags(argv: readonly string[]): readonly string[] {
  const end = argv.indexOf(END_OF_FLAGS);
  return end === -1 ? argv : argv.slice(0, end);
}

export type ReservedName = (typeof RESERVED_NAMES)[number];

export type ReservedFlag = ReservedName | `${typeof RESERVED_PREFIX}${string}`;

export function isReservedName(name: string): name is ReservedName {
  return (RESERVED_NAMES as readonly string[]).includes(name);
}

export function isReservedFlag(flag: string): flag is ReservedFlag {
  return isReservedName(flag) || flag.startsWith(RESERVED_PREFIX);
}

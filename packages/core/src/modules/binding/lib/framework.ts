import { z } from "zod";

import type { ReservedName } from "../reserved.ts";
import type { Timeout } from "./timeout.ts";

const MAX_KEY_LENGTH = 255;

const IDEMPOTENCY_KEY: z.core.$ZodBranded<z.ZodString, "IdempotencyKey"> = z
  .string()
  .regex(new RegExp(`^[\\x21-\\x7E]{1,${String(MAX_KEY_LENGTH)}}$`))
  .brand<"IdempotencyKey">();

/** The caller's Idempotency key, checked by the framework and handed to a `keyed` command's handler unchanged. */
export type IdempotencyKey = z.output<typeof IDEMPOTENCY_KEY>;

export const KEY_RULE: string = `expected 1 to ${String(MAX_KEY_LENGTH)} visible ASCII characters`;

export function parseIdempotencyKey(text: string): IdempotencyKey | null {
  const parsed = IDEMPOTENCY_KEY.safeParse(text);
  return parsed.success ? parsed.data : null;
}

export type FrameworkFlags = {
  readonly yes: boolean;
  readonly verbose: boolean;
  readonly debug: boolean;
  readonly dryRun: boolean;
  readonly idempotencyKey: IdempotencyKey | undefined;
  readonly all: boolean;
  readonly timeout: Timeout | undefined;
  readonly profile: string | undefined;
};

export type ListingFlags = {
  readonly fields: string | undefined;
  readonly limit: string | undefined;
  readonly cursor: string | undefined;
};

export type DeliveryFlags = {
  readonly value: string | undefined;
  readonly output: string | undefined;
};

/** Whether a command takes `--profile`, or why not. */
export type ProfileOffer = "taken" | "no-settings" | "argument";

/** The Framework flags a command offers beyond those every command takes. */
export type Offers = {
  readonly dryRun: boolean;
  readonly idempotencyKey: boolean;
  readonly output: boolean;
  readonly value: boolean;
  readonly fields: boolean;
  readonly paging: boolean;
  readonly profile: ProfileOffer;
};

type Switch = Exclude<keyof FrameworkFlags, "idempotencyKey" | "timeout" | "profile">;

export type FrameworkFlag =
  | { readonly applies: "switch"; readonly name: ReservedName; readonly field: Switch }
  | { readonly applies: "format"; readonly name: "format" }
  | { readonly applies: "input"; readonly name: "input" }
  | { readonly applies: "key"; readonly name: "idempotency-key" }
  | { readonly applies: "timeout"; readonly name: "timeout" }
  | { readonly applies: "profile"; readonly name: "profile" }
  | { readonly applies: "delivery"; readonly name: keyof DeliveryFlags }
  | { readonly applies: "listing"; readonly name: keyof ListingFlags }
  | {
      readonly applies: "never";
      readonly name: ReservedName;
      readonly takesValue: boolean;
      readonly because?: string;
    };

export const INPUT_FLAG = "--input";

const NO_PLAN = "it has no plan";
const NOT_KEYED = "it is not keyed";
const NOT_DELIVERABLE = "its output is neither a Resource type nor a Collection";
const NOT_COLLECTION = "its output is not a Collection";
const COLLECTION = "its output is a Collection";
const NOT_PAGINATED = "its output is not a paginated Collection";
const NO_SETTINGS = "this CLI has no Settings, so it has no Profiles";
const PROFILE_IS_AN_ARGUMENT = "it takes the name of a Profile as its argument";

function never(name: ReservedName, takesValue: boolean, because?: string): FrameworkFlag {
  return because === undefined
    ? { applies: "never", name, takesValue }
    : { applies: "never", name, takesValue, because };
}

const FRAMEWORK_FLAGS: { readonly [N in ReservedName]: FrameworkFlag } = {
  help: never("help", false),
  schema: never("schema", false),
  context: never("context", false),
  version: never("version", false),
  input: { applies: "input", name: "input" },
  output: never("output", true, NOT_DELIVERABLE),
  value: never("value", true, COLLECTION),
  fields: never("fields", true, NOT_COLLECTION),
  format: { applies: "format", name: "format" },
  limit: never("limit", true, NOT_PAGINATED),
  cursor: never("cursor", true, NOT_PAGINATED),
  all: never("all", false, NOT_PAGINATED),
  timeout: { applies: "timeout", name: "timeout" },
  profile: never("profile", true, NO_SETTINGS),
  yes: { applies: "switch", name: "yes", field: "yes" },
  "dry-run": never("dry-run", false, NO_PLAN),
  "idempotency-key": never("idempotency-key", true, NOT_KEYED),
  verbose: { applies: "switch", name: "verbose", field: "verbose" },
  debug: { applies: "switch", name: "debug", field: "debug" },
};

const KEY: FrameworkFlag = { applies: "key", name: "idempotency-key" };
const DRY_RUN: FrameworkFlag = { applies: "switch", name: "dry-run", field: "dryRun" };
const OUTPUT: FrameworkFlag = { applies: "delivery", name: "output" };
const VALUE: FrameworkFlag = { applies: "delivery", name: "value" };
const FIELDS: FrameworkFlag = { applies: "listing", name: "fields" };
const LIMIT: FrameworkFlag = { applies: "listing", name: "limit" };
const CURSOR: FrameworkFlag = { applies: "listing", name: "cursor" };
const ALL: FrameworkFlag = { applies: "switch", name: "all", field: "all" };

const PROFILE: { readonly [O in ProfileOffer]: FrameworkFlag } = {
  taken: { applies: "profile", name: "profile" },
  "no-settings": FRAMEWORK_FLAGS.profile,
  argument: never("profile", true, PROFILE_IS_AN_ARGUMENT),
};

export function frameworkFlag(name: ReservedName, offers: Offers): FrameworkFlag {
  if (name === "profile") return PROFILE[offers.profile];
  if (name === "dry-run" && offers.dryRun) return DRY_RUN;
  if (name === "idempotency-key" && offers.idempotencyKey) return KEY;
  if (name === "output" && offers.output) return OUTPUT;
  if (name === "value" && offers.value) return VALUE;
  if (name === "fields" && offers.fields) return FIELDS;
  if (offers.paging) {
    if (name === "limit") return LIMIT;
    if (name === "cursor") return CURSOR;
    if (name === "all") return ALL;
  }
  return FRAMEWORK_FLAGS[name];
}

/** The Framework flags that may be what the caller of a command meant: those it takes and those of Discovery, but never `--yes`, since a guess must not confirm anything. */
export function frameworkFlagsFor(offers: Offers): readonly ReservedName[] {
  return Object.values(FRAMEWORK_FLAGS)
    .map(({ name }) => frameworkFlag(name, offers))
    .filter((flag) => flag.applies !== "never" || flag.because === undefined)
    .map(({ name }) => name)
    .filter((name) => name !== "yes");
}

/** Whether a Reserved name is that of a Framework flag that takes no value, whatever the command. */
export function takesNoValue(name: ReservedName): boolean {
  const flag = FRAMEWORK_FLAGS[name];
  return flag.applies === "switch" || (flag.applies === "never" && !flag.takesValue);
}

export const FORMATS = ["json"] as const;

/** The Framework flags the renderer writes for a typed run, by the field names a test passes them under. */
export type RenderedFlags = {
  readonly yes?: boolean;
  readonly dryRun?: boolean;
  readonly idempotencyKey?: string;
  readonly output?: string;
  readonly fields?: readonly string[];
  readonly limit?: number;
  readonly cursor?: string;
  readonly all?: boolean;
  readonly timeout?: string;
  readonly profile?: string;
};

export type FlagForm = {
  readonly name: ReservedName;
  readonly takes: "switch" | "text" | "number" | "list";
};

export const RENDERED_FLAGS: { readonly [K in keyof RenderedFlags]-?: FlagForm } = {
  yes: { name: "yes", takes: "switch" },
  dryRun: { name: "dry-run", takes: "switch" },
  idempotencyKey: { name: "idempotency-key", takes: "text" },
  output: { name: "output", takes: "text" },
  fields: { name: "fields", takes: "list" },
  limit: { name: "limit", takes: "number" },
  cursor: { name: "cursor", takes: "text" },
  all: { name: "all", takes: "switch" },
  timeout: { name: "timeout", takes: "text" },
  profile: { name: "profile", takes: "text" },
};

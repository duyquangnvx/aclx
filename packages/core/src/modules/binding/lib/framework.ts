import { z } from "zod";

import type { ReservedName } from "../reserved.ts";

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
};

export type DeliveryFlags = {
  readonly value: string | undefined;
  readonly output: string | undefined;
};

/** The Framework flags a command offers beyond those every command takes. */
export type Offers = {
  readonly dryRun: boolean;
  readonly idempotencyKey: boolean;
  readonly output: boolean;
};

type Switch = Exclude<keyof FrameworkFlags, "idempotencyKey">;

export type FrameworkFlag =
  | { readonly applies: "switch"; readonly name: ReservedName; readonly field: Switch }
  | { readonly applies: "format"; readonly name: "format" }
  | { readonly applies: "input"; readonly name: "input" }
  | { readonly applies: "key"; readonly name: "idempotency-key" }
  | { readonly applies: "delivery"; readonly name: keyof DeliveryFlags }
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
const NOT_PAGINATED = "its output is not a paginated Collection";
const LATER = "it is reserved for a later version";

function never(name: ReservedName, takesValue: boolean, because?: string): FrameworkFlag {
  return because === undefined
    ? { applies: "never", name, takesValue }
    : { applies: "never", name, takesValue, because };
}

export const FRAMEWORK_FLAGS: { readonly [N in ReservedName]: FrameworkFlag } = {
  help: never("help", false),
  schema: never("schema", false),
  context: never("context", false),
  version: never("version", false),
  input: { applies: "input", name: "input" },
  output: never("output", true, NOT_DELIVERABLE),
  value: { applies: "delivery", name: "value" },
  fields: never("fields", true, NOT_COLLECTION),
  format: { applies: "format", name: "format" },
  limit: never("limit", true, NOT_PAGINATED),
  cursor: never("cursor", true, NOT_PAGINATED),
  all: never("all", false, NOT_PAGINATED),
  yes: { applies: "switch", name: "yes", field: "yes" },
  "dry-run": never("dry-run", false, NO_PLAN),
  "idempotency-key": never("idempotency-key", true, NOT_KEYED),
  verbose: { applies: "switch", name: "verbose", field: "verbose" },
  debug: { applies: "switch", name: "debug", field: "debug" },
  stream: never("stream", false, LATER),
  timeout: never("timeout", false, LATER),
  interactive: never("interactive", false, LATER),
  profile: never("profile", false, LATER),
  confirm: never("confirm", false, LATER),
  from: never("from", false, LATER),
};

const KEY: FrameworkFlag = { applies: "key", name: "idempotency-key" };
const DRY_RUN: FrameworkFlag = { applies: "switch", name: "dry-run", field: "dryRun" };
const OUTPUT: FrameworkFlag = { applies: "delivery", name: "output" };

export function frameworkFlag(name: ReservedName, offers: Offers): FrameworkFlag {
  if (name === "dry-run" && offers.dryRun) return DRY_RUN;
  if (name === "idempotency-key" && offers.idempotencyKey) return KEY;
  if (name === "output" && offers.output) return OUTPUT;
  return FRAMEWORK_FLAGS[name];
}

export const FORMATS = ["json"] as const;

/** The Framework flags the renderer writes for a typed run, by the field names a test passes them under. */
export type RenderedFlags = {
  readonly yes?: boolean;
  readonly dryRun?: boolean;
  readonly idempotencyKey?: string;
  readonly output?: string;
};

export type FlagForm = { readonly name: ReservedName; readonly takes: "switch" | "text" };

export const RENDERED_FLAGS: { readonly [K in keyof RenderedFlags]-?: FlagForm } = {
  yes: { name: "yes", takes: "switch" },
  dryRun: { name: "dry-run", takes: "switch" },
  idempotencyKey: { name: "idempotency-key", takes: "text" },
  output: { name: "output", takes: "text" },
};

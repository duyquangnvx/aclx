import type { ReservedName } from "../reserved.ts";

export type FrameworkFlags = {
  readonly yes: boolean;
  readonly verbose: boolean;
  readonly debug: boolean;
};

type Switch = keyof FrameworkFlags;

export type DeliveryFlags = {
  readonly value: string | undefined;
  readonly output: string | undefined;
};

export type FrameworkFlag =
  | { readonly applies: "switch"; readonly name: Switch }
  | { readonly applies: "format"; readonly name: "format" }
  | { readonly applies: "input"; readonly name: "input" }
  | { readonly applies: "delivery"; readonly name: keyof DeliveryFlags }
  | {
      readonly applies: "never";
      readonly name: ReservedName;
      readonly takesValue: boolean;
      readonly because?: string;
    };

export const INPUT_FLAG = "--input";

const NO_PLAN = "it has no plan";
export const NOT_DELIVERABLE = "its output is neither a Resource type nor a Collection";
const NOT_COLLECTION = "its output is not a Collection";
const NOT_PAGINATED = "its output is not a paginated Collection";
const LATER = "it is reserved for a later version";

export function never(name: ReservedName, takesValue: boolean, because?: string): FrameworkFlag {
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
  output: { applies: "delivery", name: "output" },
  value: { applies: "delivery", name: "value" },
  fields: never("fields", true, NOT_COLLECTION),
  format: { applies: "format", name: "format" },
  limit: never("limit", true, NOT_PAGINATED),
  cursor: never("cursor", true, NOT_PAGINATED),
  all: never("all", false, NOT_PAGINATED),
  yes: { applies: "switch", name: "yes" },
  "dry-run": never("dry-run", false, NO_PLAN),
  "idempotency-key": never("idempotency-key", true),
  verbose: { applies: "switch", name: "verbose" },
  debug: { applies: "switch", name: "debug" },
  stream: never("stream", false, LATER),
  timeout: never("timeout", false, LATER),
  interactive: never("interactive", false, LATER),
  profile: never("profile", false, LATER),
  confirm: never("confirm", false, LATER),
  from: never("from", false, LATER),
};

export const FORMATS = ["json"] as const;

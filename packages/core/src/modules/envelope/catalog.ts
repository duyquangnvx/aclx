import type { FileRef } from "../workspace/workspace.ts";

export type Outcome = "not_started" | "not_applied" | "applied" | "partial" | "unknown";

export type RecoveryStrategy =
  | "retry"
  | "retry_same_key"
  | "reconcile"
  | "correct_input"
  | "manual"
  | "none";

type Effect = "read" | "write" | "destructive";

export type Idempotency = "natural" | "keyed" | "none";

type IssueKind =
  | "invalid"
  | "missing"
  | "unknown_flag"
  | "not_applicable"
  | "source_conflict"
  | "unresolvable";

export type InputIssue = {
  readonly path: readonly (string | number)[];
  readonly kind: IssueKind;
  readonly message: string;
};

type DetailsByCode = {
  readonly NOT_FOUND: null;
  readonly AMBIGUOUS: { readonly candidates: readonly string[] };
  readonly CONFLICT: null;
  readonly USER_ACTION_REQUIRED: null;
  readonly UNKNOWN_COMMAND: { readonly candidates: readonly string[] };
  readonly INVALID_INPUT: null;
  readonly CONFIRMATION_REQUIRED: null;
  readonly OUTPUT_LIMIT_EXCEEDED: {
    readonly size: number;
    readonly limit: number;
    readonly envelope: FileRef;
  };
  readonly AUTH_REQUIRED: null;
  readonly PERMISSION_DENIED: null;
  readonly RATE_LIMITED: { readonly retryAfterMs: number };
  readonly UNAVAILABLE: { readonly cause: "timeout" | "network" | "upstream" };
  readonly INTERNAL: null;
  readonly ARTIFACT_WRITE_FAILED: null;
};

export type ErrorCode = keyof DetailsByCode;

export type Details<C extends ErrorCode> = DetailsByCode[C];

export type FrameworkOnlyCode =
  | "UNKNOWN_COMMAND"
  | "INVALID_INPUT"
  | "CONFIRMATION_REQUIRED"
  | "OUTPUT_LIMIT_EXCEEDED"
  | "INTERNAL"
  | "ARTIFACT_WRITE_FAILED";

export type DeclarableCode = Exclude<ErrorCode, FrameworkOnlyCode>;

export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

/** A command a failure suggests: a Bash line, the argv starting with the binary's name, and the Input document when it is read through `--input -`. */
export type SuggestedCommand = {
  readonly command: string;
  readonly argv: readonly string[];
  readonly stdin?: { readonly [key: string]: Json };
};

type Recovery = { readonly strategy: RecoveryStrategy } & (
  | { readonly command?: never }
  | SuggestedCommand
);

export type CatalogError = {
  readonly [C in ErrorCode]: {
    readonly code: C;
    readonly message: string;
    readonly outcome: Outcome;
    readonly recovery: Recovery;
  } & (C extends "INVALID_INPUT"
    ? { readonly issues: readonly InputIssue[] }
    : DetailsByCode[C] extends null
      ? unknown
      : { readonly details: DetailsByCode[C] });
}[ErrorCode];

type FailureClass = "business" | "usage" | "auth" | "transient" | "cli";

const CATALOG: {
  readonly [C in ErrorCode]: {
    readonly class: FailureClass;
    readonly message: string;
    readonly details: DetailsByCode[C] extends null ? false : true;
  };
} = {
  NOT_FOUND: { class: "business", message: "The requested item does not exist", details: false },
  AMBIGUOUS: {
    class: "business",
    message: "The request matches more than one item",
    details: true,
  },
  CONFLICT: {
    class: "business",
    message: "The request conflicts with the current state",
    details: false,
  },
  USER_ACTION_REQUIRED: {
    class: "business",
    message: "A person must act before this can go on",
    details: false,
  },
  UNKNOWN_COMMAND: { class: "usage", message: "Unknown command", details: true },
  INVALID_INPUT: { class: "usage", message: "The input is invalid", details: false },
  CONFIRMATION_REQUIRED: { class: "usage", message: "This command needs --yes", details: false },
  OUTPUT_LIMIT_EXCEEDED: {
    class: "usage",
    message: "The result exceeds the Output budget",
    details: true,
  },
  AUTH_REQUIRED: { class: "auth", message: "Authentication is required", details: false },
  PERMISSION_DENIED: { class: "auth", message: "Permission denied", details: false },
  RATE_LIMITED: { class: "transient", message: "Rate limited", details: true },
  UNAVAILABLE: {
    class: "transient",
    message: "A service this command needs is unavailable",
    details: true,
  },
  INTERNAL: { class: "cli", message: "Unexpected error", details: false },
  ARTIFACT_WRITE_FAILED: {
    class: "cli",
    message: "An Artifact could not be written",
    details: false,
  },
};

const EXIT_CODES: Readonly<Record<FailureClass, number>> = {
  business: 1,
  usage: 2,
  auth: 3,
  transient: 4,
  cli: 5,
};

const FRAMEWORK_ONLY_CODES: ReadonlySet<string> = new Set<FrameworkOnlyCode>([
  "UNKNOWN_COMMAND",
  "INVALID_INPUT",
  "CONFIRMATION_REQUIRED",
  "OUTPUT_LIMIT_EXCEEDED",
  "INTERNAL",
  "ARTIFACT_WRITE_FAILED",
]);

export function isDeclarableCode(code: string): code is DeclarableCode {
  return Object.hasOwn(CATALOG, code) && !FRAMEWORK_ONLY_CODES.has(code);
}

export function takesDetails(code: ErrorCode): boolean {
  return CATALOG[code].details;
}

export function exitCodeOf(code: ErrorCode): number {
  return EXIT_CODES[CATALOG[code].class];
}

export function defaultMessageOf(code: ErrorCode): string {
  return CATALOG[code].message;
}

export function mayHaveApplied(outcome: Outcome): boolean {
  return outcome === "applied" || outcome === "partial" || outcome === "unknown";
}

export type DeclaredEffect = { readonly effect: Effect; readonly idempotency?: Idempotency };

function codeRule(code: ErrorCode, declared: DeclaredEffect | undefined): RecoveryStrategy | null {
  if (code === "OUTPUT_LIMIT_EXCEEDED") {
    return declared === undefined || declared.effect === "read" ? "correct_input" : "none";
  }
  return null;
}

function afterPossibleChange(
  idempotency: Idempotency | undefined,
  keyGiven: boolean,
): RecoveryStrategy {
  if (idempotency === "natural") return "retry";
  return idempotency === "keyed" && keyGiven ? "retry_same_key" : "reconcile";
}

function beforeAnyChange(code: ErrorCode): RecoveryStrategy {
  if (code === "AMBIGUOUS") return "correct_input";
  if (code === "CONFLICT") return "reconcile";
  if (code === "USER_ACTION_REQUIRED") return "manual";
  switch (CATALOG[code].class) {
    case "usage":
      return "correct_input";
    case "transient":
      return "retry";
    case "auth":
      return "manual";
    case "business":
    case "cli":
      return "none";
  }
}

/**
 * Derives a failure's recovery strategy from the outcome, the Idempotency and whether the caller gave an
 * Idempotency key; a code's own rule wins.
 */
export function deriveStrategy(
  code: ErrorCode,
  outcome: Outcome,
  declared: DeclaredEffect | undefined,
  keyGiven = false,
): RecoveryStrategy {
  return (
    codeRule(code, declared) ??
    (mayHaveApplied(outcome)
      ? afterPossibleChange(declared?.idempotency, keyGiven)
      : beforeAnyChange(code))
  );
}

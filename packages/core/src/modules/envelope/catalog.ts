import { z } from "zod";

import { type Interrupt, INTERRUPTS } from "../host/host.ts";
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

const ISSUE_KINDS = [
  "invalid",
  "missing",
  "unknown_flag",
  "not_applicable",
  "source_conflict",
  "unresolvable",
] as const;

type IssueKind = (typeof ISSUE_KINDS)[number];

const UNAVAILABLE_CAUSES = ["timeout", "network", "upstream"] as const;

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
  readonly RATE_LIMITED: { readonly retryAfterMs: number | null };
  readonly UNAVAILABLE: { readonly cause: (typeof UNAVAILABLE_CAUSES)[number] };
  readonly DEADLINE_EXCEEDED: { readonly timeoutMs: number };
  readonly CANCELLED: { readonly signal: Interrupt };
  readonly STDOUT_CLOSED: null;
  readonly INTERNAL: null;
  readonly ARTIFACT_WRITE_FAILED: null;
};

export type ErrorCode = keyof DetailsByCode;

export type Details<C extends ErrorCode> = DetailsByCode[C];

export type UndeclarableCode =
  | "UNKNOWN_COMMAND"
  | "INVALID_INPUT"
  | "CONFIRMATION_REQUIRED"
  | "OUTPUT_LIMIT_EXCEEDED"
  | "DEADLINE_EXCEEDED"
  | "CANCELLED"
  | "STDOUT_CLOSED"
  | "INTERNAL"
  | "ARTIFACT_WRITE_FAILED";

export type DeclarableCode = Exclude<ErrorCode, UndeclarableCode>;

export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

/** A suggested command as the Envelope holds it: a Bash line, the argv starting with the binary's name, and the Input document when it is read through `--input -`. */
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

type FailureClass = "business" | "usage" | "auth" | "transient" | "cli" | "unread";

type ClassOf<C extends ErrorCode> = C extends "CANCELLED" ? "interrupt" : FailureClass;

const candidates = z.object({ candidates: z.array(z.string()) });
const fileReference = z.object({ path: z.string(), mimeType: z.string(), size: z.number() });

type DetailsSchema<D> = D extends null
  ? null
  : z.core.$ZodType<{
      readonly [K in keyof D]: D[K] extends FileRef ? z.output<typeof fileReference> : D[K];
    }>;

/** The `issues` of an INVALID_INPUT failure, as a schema for `--schema`. */
export const ISSUES_SCHEMA: z.core.$ZodType = z.array(
  z.object({
    path: z.array(z.union([z.string(), z.number()])),
    kind: z.enum(ISSUE_KINDS),
    message: z.string(),
  }),
);

const CATALOG: {
  readonly [C in ErrorCode]: {
    readonly class: ClassOf<C>;
    readonly declarable: C extends UndeclarableCode ? false : true;
    readonly message: string;
    readonly details: DetailsSchema<DetailsByCode[C]>;
  };
} = {
  NOT_FOUND: {
    class: "business",
    declarable: true,
    message: "The requested item does not exist",
    details: null,
  },
  AMBIGUOUS: {
    class: "business",
    declarable: true,
    message: "The request matches more than one item",
    details: candidates,
  },
  CONFLICT: {
    class: "business",
    declarable: true,
    message: "The request conflicts with the current state",
    details: null,
  },
  USER_ACTION_REQUIRED: {
    class: "business",
    declarable: true,
    message: "A person must act before this can go on",
    details: null,
  },
  UNKNOWN_COMMAND: {
    class: "usage",
    declarable: false,
    message: "Unknown command",
    details: candidates,
  },
  INVALID_INPUT: {
    class: "usage",
    declarable: false,
    message: "The input is invalid",
    details: null,
  },
  CONFIRMATION_REQUIRED: {
    class: "usage",
    declarable: false,
    message: "This command needs --yes",
    details: null,
  },
  OUTPUT_LIMIT_EXCEEDED: {
    class: "usage",
    declarable: false,
    message: "The result exceeds the Output budget",
    details: z.object({
      size: z.number(),
      limit: z.number(),
      envelope: fileReference,
    }),
  },
  AUTH_REQUIRED: {
    class: "auth",
    declarable: true,
    message: "Authentication is required",
    details: null,
  },
  PERMISSION_DENIED: {
    class: "auth",
    declarable: true,
    message: "Permission denied",
    details: null,
  },
  RATE_LIMITED: {
    class: "transient",
    declarable: true,
    message: "Rate limited",
    details: z.object({ retryAfterMs: z.number().nullable() }),
  },
  UNAVAILABLE: {
    class: "transient",
    declarable: true,
    message: "A service this command needs is unavailable",
    details: z.object({ cause: z.enum(UNAVAILABLE_CAUSES) }),
  },
  DEADLINE_EXCEEDED: {
    class: "transient",
    declarable: false,
    message: "The Run's Timeout ran out",
    details: z.object({ timeoutMs: z.number() }),
  },
  CANCELLED: {
    class: "interrupt",
    declarable: false,
    message: "The Run was interrupted",
    details: z.object({ signal: z.enum(INTERRUPTS) }),
  },
  STDOUT_CLOSED: {
    class: "unread",
    declarable: false,
    message: "stdout was closed before the whole result was written",
    details: null,
  },
  INTERNAL: { class: "cli", declarable: false, message: "Unexpected error", details: null },
  ARTIFACT_WRITE_FAILED: {
    class: "cli",
    declarable: false,
    message: "An Artifact could not be written",
    details: null,
  },
};

const EXIT_CODES: Readonly<Record<FailureClass, number>> = {
  business: 1,
  usage: 2,
  auth: 3,
  transient: 4,
  cli: 5,
  unread: 141,
};

const INTERRUPT_EXIT_CODES: Readonly<Record<Interrupt, number>> = { SIGINT: 130, SIGTERM: 143 };

function isErrorCode(code: string): code is ErrorCode {
  return Object.hasOwn(CATALOG, code);
}

export function isDeclarableCode(code: string): code is DeclarableCode {
  return isErrorCode(code) && CATALOG[code].declarable;
}

export function takesDetails(code: ErrorCode): boolean {
  return CATALOG[code].details !== null;
}

/** Every catalog code in catalog order. */
export const ERROR_CODES: readonly ErrorCode[] = Object.keys(CATALOG).filter(isErrorCode);

/** The schema of a code's `details`, or null for a code without them. */
export function detailsSchemaOf(code: ErrorCode): z.core.$ZodType | null {
  return CATALOG[code].details;
}

/** Every exit code a failure with this code can have. */
export function exitCodesOf(code: ErrorCode): readonly number[] {
  if (code === "CANCELLED") return Object.values(INTERRUPT_EXIT_CODES);
  return [EXIT_CODES[CATALOG[code].class]];
}

export function exitCodeOf(error: CatalogError): number {
  if (error.code === "CANCELLED") return INTERRUPT_EXIT_CODES[error.details.signal];
  return EXIT_CODES[CATALOG[error.code].class];
}

export function defaultMessageOf(code: ErrorCode): string {
  return CATALOG[code].message;
}

/** The message of an `INTERNAL` failure, which never carries that of the error itself. */
export function unexpectedErrorIn(commandPath: string): string {
  return `Unexpected error in ${commandPath}`;
}

export function mayHaveApplied(outcome: Outcome): boolean {
  return outcome === "applied" || outcome === "partial" || outcome === "unknown";
}

export type DeclaredEffect = { readonly effect: Effect; readonly idempotency?: Idempotency };

type Unchanged = "not_started" | "not_applied";

/** What a failure says about the change a command made, and what decides whether a repeat is safe once something may have changed. A command that is not loaded has no declared effect. */
export type Standing =
  | {
      readonly outcome: Unchanged;
      readonly execution?: DeclaredEffect | undefined;
      readonly keyGiven?: boolean;
    }
  | {
      readonly outcome: Exclude<Outcome, Unchanged>;
      readonly execution: DeclaredEffect | undefined;
      readonly keyGiven: boolean;
    };

function codeRule(code: ErrorCode, outcome: Outcome): RecoveryStrategy | null {
  if (code === "OUTPUT_LIMIT_EXCEEDED") return mayHaveApplied(outcome) ? "none" : "correct_input";
  return null;
}

function adviceOfCode(code: ErrorCode): RecoveryStrategy {
  if (code === "AMBIGUOUS") return "correct_input";
  if (code === "CONFLICT") return "reconcile";
  if (code === "USER_ACTION_REQUIRED") return "manual";
  switch (CATALOG[code].class) {
    case "usage":
      return "correct_input";
    case "transient":
    case "unread":
      return "retry";
    case "auth":
      return "manual";
    case "business":
    case "cli":
    case "interrupt":
      return "none";
  }
}

function afterPossibleChange(
  code: ErrorCode,
  idempotency: Idempotency | undefined,
  keyGiven: boolean,
): RecoveryStrategy {
  if (idempotency === "natural") {
    const { class: failureClass } = CATALOG[code];
    const saysNothingAboutARepeat = failureClass === "cli" || failureClass === "interrupt";
    return saysNothingAboutARepeat ? "reconcile" : adviceOfCode(code);
  }
  return idempotency === "keyed" && keyGiven ? "retry_same_key" : "reconcile";
}

function deriveStrategy(
  code: ErrorCode,
  { outcome, execution, keyGiven = false }: Standing,
): RecoveryStrategy {
  return (
    codeRule(code, outcome) ??
    (mayHaveApplied(outcome)
      ? afterPossibleChange(code, execution?.idempotency, keyGiven)
      : adviceOfCode(code))
  );
}

function strategyFor(
  code: ErrorCode,
  standing: Standing,
  chosen: RecoveryStrategy | undefined,
): RecoveryStrategy {
  const derived = deriveStrategy(code, standing);
  const dropsTheKey = derived === "retry_same_key" && chosen === "manual";
  return dropsTheKey ? derived : (chosen ?? derived);
}

type ErrorParts<C extends Exclude<ErrorCode, "INVALID_INPUT">> = {
  readonly code: C;
  readonly message: string;
  readonly details: Details<C>;
  readonly strategy?: [C] extends [DeclarableCode] ? RecoveryStrategy | undefined : never;
};

/** `strategy` replaces the derived one, except that `manual` leaves a `retry_same_key`, so the caller keeps its Idempotency key. */
export function catalogError<C extends Exclude<ErrorCode, "INVALID_INPUT">>(
  standing: Standing,
  { code, message, details, strategy: chosen }: ErrorParts<C>,
): CatalogError {
  const { outcome } = standing;
  const strategy = strategyFor(code, standing, chosen);
  const reported = { code, message, outcome, recovery: { strategy } };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript cannot correlate a generic code with its member of the CatalogError union.
  return (details === null ? reported : { ...reported, details }) as CatalogError;
}

export function invalidInput(
  commandPath: string,
  outcome: Unchanged,
  issues: readonly InputIssue[],
): CatalogError {
  return {
    code: "INVALID_INPUT",
    message: `Invalid input for ${commandPath}`,
    outcome,
    recovery: { strategy: deriveStrategy("INVALID_INPUT", { outcome }) },
    issues,
  };
}

/** Adds the command a failure suggests to its Recovery. */
export function suggesting(error: CatalogError, command: SuggestedCommand): CatalogError {
  const { strategy } = error.recovery;
  return { ...error, recovery: { strategy, ...command } };
}

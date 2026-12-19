import type { Host } from "../host/host.ts";

type Outcome = "not_started" | "not_applied" | "applied" | "partial" | "unknown";

type RecoveryStrategy =
  | "retry"
  | "retry_same_key"
  | "reconcile"
  | "correct_input"
  | "manual"
  | "none";

type Recovery = { readonly strategy: RecoveryStrategy };

type Reported = {
  readonly message: string;
  readonly outcome: Outcome;
  readonly recovery: Recovery;
};

type InputIssueKind = "invalid" | "missing" | "unknown_flag" | "source_conflict";

export type InputIssue = {
  readonly path: readonly (string | number)[];
  readonly kind: InputIssueKind;
  readonly message: string;
};

export type CatalogError =
  | (Reported & {
      readonly code: "INVALID_INPUT";
      readonly issues: readonly InputIssue[];
    })
  | (Reported & {
      readonly code: "UNKNOWN_COMMAND";
      readonly details: { readonly candidates: readonly string[] };
    })
  | (Reported & { readonly code: "INTERNAL" });

export type ErrorCode = CatalogError["code"];

type Warning = { readonly code: string; readonly message: string };

type Meta = {
  readonly runId: string;
  readonly durationMs: number;
  readonly warnings: readonly Warning[];
};

export type Success<D = unknown> = { readonly ok: true; readonly data: D; readonly meta: Meta };

export type Failure = { readonly ok: false; readonly error: CatalogError; readonly meta: Meta };

export type Envelope<D = unknown> = Success<D> | Failure;

const EXIT_CODES: Readonly<Record<ErrorCode, number>> = {
  UNKNOWN_COMMAND: 2,
  INVALID_INPUT: 2,
  INTERNAL: 5,
};
const SUCCESS_EXIT_CODE = 0;

export function unknownCommand(message: string, candidates: readonly string[]): CatalogError {
  return {
    code: "UNKNOWN_COMMAND",
    message,
    outcome: "not_started",
    recovery: { strategy: "correct_input" },
    details: { candidates },
  };
}

export function invalidInput(commandPath: string, issues: readonly InputIssue[]): CatalogError {
  return {
    code: "INVALID_INPUT",
    message: `Invalid input for ${commandPath}`,
    outcome: "not_started",
    recovery: { strategy: "correct_input" },
    issues,
  };
}

export function internalError(commandPath: string): CatalogError {
  return {
    code: "INTERNAL",
    message: `Unexpected error in ${commandPath}`,
    outcome: "not_applied",
    recovery: { strategy: "none" },
  };
}

export function writeEnvelope(envelope: Envelope, host: Host): void {
  const line = `${JSON.stringify(envelope)}\n`;
  if (envelope.ok) {
    host.stdout.write(line);
    host.setExitCode(SUCCESS_EXIT_CODE);
    return;
  }
  host.stderr.write(line);
  host.setExitCode(EXIT_CODES[envelope.error.code]);
}

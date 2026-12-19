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

export type CatalogError =
  | (Reported & {
      readonly code: "UNKNOWN_COMMAND";
      readonly details: { readonly candidates: readonly string[] };
    })
  | (Reported & { readonly code: "INTERNAL" });

export type ErrorCode = CatalogError["code"];

export type Warning = { readonly code: string; readonly message: string };

export type DiscoveryMeta = { readonly durationMs: number; readonly warnings: readonly Warning[] };

type RunMeta = DiscoveryMeta & { readonly runId: string };

export type Success<D = unknown, M = RunMeta> = {
  readonly ok: true;
  readonly data: D;
  readonly meta: M;
};

export type Failure<M = RunMeta> = {
  readonly ok: false;
  readonly error: CatalogError;
  readonly meta: M;
};

export type Envelope<D = unknown> = Success<D> | Failure;

/** The Envelope of a Discovery flag: its `meta` carries no `runId`. */
export type DiscoveryEnvelope<D = unknown> = Success<D, DiscoveryMeta> | Failure<DiscoveryMeta>;

const EXIT_CODES: Readonly<Record<ErrorCode, number>> = { UNKNOWN_COMMAND: 2, INTERNAL: 5 };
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

export function internalError(commandPath: string): CatalogError {
  return {
    code: "INTERNAL",
    message: `Unexpected error in ${commandPath}`,
    outcome: "not_applied",
    recovery: { strategy: "none" },
  };
}

export function writeEnvelope(envelope: Envelope | DiscoveryEnvelope, host: Host): void {
  const line = `${JSON.stringify(envelope)}\n`;
  if (envelope.ok) {
    host.stdout.write(line);
    host.setExitCode(SUCCESS_EXIT_CODE);
    return;
  }
  host.stderr.write(line);
  host.setExitCode(EXIT_CODES[envelope.error.code]);
}

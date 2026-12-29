import type { Host } from "../host/host.ts";
import {
  type CatalogError,
  type Details,
  type ErrorCode,
  exitCodeOf,
  deriveStrategy,
  type InputIssue,
  mayHaveApplied,
  type Outcome,
  type RecoveryStrategy,
  type SuggestedCommand,
} from "./catalog.ts";

export type Warning = { readonly code: string; readonly message: string };

/** The warning of a Run that could not remove what it kept on disk while it worked. */
export const CLEANUP_FAILED: Warning = {
  code: "CLEANUP_FAILED",
  message: "Removing the Run's temporary files failed",
};

type DiscoveryMeta = { readonly durationMs: number; readonly warnings: readonly Warning[] };

/** `profile` is the Profile the Run used, or null for none; only a CLI with Settings has it. */
export type RunMeta = DiscoveryMeta & {
  readonly runId: string;
  readonly profile?: string | null;
};

/** What a Collection's Envelope tells about the rest of the list: the items here, the next page, the total and the fields kept. */
export type CollectionMeta = {
  readonly count: number;
  readonly nextCursor: string | null;
  readonly total?: number;
  readonly fields: readonly string[];
};

/** The Envelope of a result; `next` asks about work that goes on after the Run, and only a `pending` result has it. */
export type Success<D = unknown, M = RunMeta & Partial<CollectionMeta>> = {
  readonly ok: true;
  readonly data: D;
  readonly next?: SuggestedCommand;
  readonly plan?: never;
  readonly meta: M;
};

/** The Envelope of a `--dry-run`: the command's plan instead of its result. */
export type DryRun<P = unknown> = {
  readonly ok: true;
  readonly plan: P;
  readonly data?: never;
  readonly next?: never;
  readonly meta: RunMeta;
};

export type Failure<M = RunMeta, C extends ErrorCode = ErrorCode> = {
  readonly ok: false;
  readonly error: Extract<CatalogError, { readonly code: C }>;
  readonly meta: M;
};

export type Envelope<D = unknown, P = unknown> = Success<D> | DryRun<P> | Failure;

export type RunEnvelope<D, C extends ErrorCode, M = RunMeta> = Success<D, M> | Failure<RunMeta, C>;

export type DryRunEnvelope<P, C extends ErrorCode> = DryRun<P> | Failure<RunMeta, C>;

/** The Envelope of a Discovery flag: its `meta` carries no `runId`. */
export type DiscoveryEnvelope<D = unknown> =
  | (Success<D, DiscoveryMeta> & { readonly next?: never })
  | Failure<DiscoveryMeta>;

export const SUCCESS_EXIT_CODE = 0;

type ErrorParts<C extends Exclude<ErrorCode, "INVALID_INPUT">> = {
  readonly code: C;
  readonly message: string;
  readonly outcome: Outcome;
  readonly strategy: RecoveryStrategy;
  readonly details: Details<C>;
};

/** Builds one catalog error; the cast is sound because `details` is typed by the same `code`. */
export function catalogError<C extends Exclude<ErrorCode, "INVALID_INPUT">>(
  parts: ErrorParts<C>,
): CatalogError {
  const { code, message, outcome, strategy, details } = parts;
  const reported = { code, message, outcome, recovery: { strategy } };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript cannot correlate a generic code with its member of the CatalogError union.
  return (details === null ? reported : { ...reported, details }) as CatalogError;
}

/** Adds the command a failure suggests to its Recovery. */
export function suggesting(error: CatalogError, command: SuggestedCommand): CatalogError {
  const { strategy } = error.recovery;
  return { ...error, recovery: { strategy, ...command } };
}

export function invalidInput(
  commandPath: string,
  outcome: "not_started" | "not_applied",
  issues: readonly InputIssue[],
): CatalogError {
  return {
    code: "INVALID_INPUT",
    message: `Invalid input for ${commandPath}`,
    outcome,
    recovery: { strategy: deriveStrategy("INVALID_INPUT", outcome, undefined) },
    issues,
  };
}

function saidByTheExitCode({ code, outcome }: CatalogError): boolean {
  return code === "STDOUT_CLOSED" && !mayHaveApplied(outcome);
}

/** Writes an Envelope to its stream and sets the exit code. A closed stdout that cost the caller nothing but the answer is left to the exit code alone. */
export function writeEnvelope(envelope: Envelope | DiscoveryEnvelope, host: Host): void {
  const line = `${JSON.stringify(envelope)}\n`;
  if (envelope.ok) {
    host.stdout.write(line);
    host.setExitCode(SUCCESS_EXIT_CODE);
    return;
  }
  if (!saidByTheExitCode(envelope.error)) host.stderr.write(line);
  host.setExitCode(exitCodeOf(envelope.error));
}

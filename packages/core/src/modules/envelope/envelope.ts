import type { Host } from "../host/host.ts";
import {
  type CatalogError,
  type ErrorCode,
  exitCodeOf,
  mayHaveApplied,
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

function saidByTheExitCode({ code, outcome }: CatalogError): boolean {
  return code === "STDOUT_CLOSED" && !mayHaveApplied(outcome);
}

/** An Envelope as it is written: one line of JSON. */
export function lineOf(envelope: Envelope | DiscoveryEnvelope): string {
  return `${JSON.stringify(envelope)}\n`;
}

/** Writes an Envelope, whose line the caller may have already, to its stream and sets the exit code. A closed stdout that cost the caller nothing but the answer is left to the exit code alone. */
export function writeEnvelope(
  envelope: Envelope | DiscoveryEnvelope,
  host: Host,
  line: string = lineOf(envelope),
): void {
  if (envelope.ok) {
    host.stdout.write(line);
    host.setExitCode(SUCCESS_EXIT_CODE);
    return;
  }
  if (!saidByTheExitCode(envelope.error)) host.stderr.write(line);
  host.setExitCode(exitCodeOf(envelope.error));
}

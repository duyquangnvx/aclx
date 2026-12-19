import type { Host } from "../host/host.ts";
import {
  type CatalogError,
  type Details,
  type ErrorCode,
  exitCodeOf,
  type Outcome,
  type RecoveryStrategy,
} from "./catalog.ts";

export type Warning = { readonly code: string; readonly message: string };

type DiscoveryMeta = { readonly durationMs: number; readonly warnings: readonly Warning[] };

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

const SUCCESS_EXIT_CODE = 0;

type ErrorParts<C extends ErrorCode> = {
  readonly code: C;
  readonly message: string;
  readonly outcome: Outcome;
  readonly strategy: RecoveryStrategy;
  readonly details: Details<C>;
};

/** Builds one catalog error; the cast is sound because `details` is typed by the same `code`. */
export function catalogError<C extends ErrorCode>(parts: ErrorParts<C>): CatalogError {
  const { code, message, outcome, strategy, details } = parts;
  const reported = { code, message, outcome, recovery: { strategy } };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript cannot correlate a generic code with its member of the CatalogError union.
  return (details === null ? reported : { ...reported, details }) as CatalogError;
}

export function writeEnvelope(envelope: Envelope | DiscoveryEnvelope, host: Host): void {
  const line = `${JSON.stringify(envelope)}\n`;
  if (envelope.ok) {
    host.stdout.write(line);
    host.setExitCode(SUCCESS_EXIT_CODE);
    return;
  }
  host.stderr.write(line);
  host.setExitCode(exitCodeOf(envelope.error.code));
}

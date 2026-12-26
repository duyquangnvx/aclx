import { inspect } from "node:util";

import type { Cli } from "../../definition/define.ts";
import type { CatalogError } from "../../envelope/catalog.ts";
import {
  type DiscoveryEnvelope,
  type Envelope,
  type RunMeta,
  SUCCESS_EXIT_CODE,
  type Warning,
  writeEnvelope,
} from "../../envelope/envelope.ts";
import { lostAnswer } from "../../envelope/lost-answer.ts";
import type { Host } from "../../host/host.ts";
import type { FileRef } from "../../workspace/workspace.ts";
import { keepOversized, sizeOf } from "./budget.ts";
import type { Settled } from "./settled.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

export type Answering = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly startedAt: number;
  readonly debug: boolean;
  readonly warnings: readonly Warning[];
  readonly report: (warning: Warning) => void;
};

async function printErrors(settled: Settled, host: Host): Promise<void> {
  const errors = new Set(await host.uncaught.raised());
  if (settled.kind === "fault") errors.add(settled.thrown);
  for (const error of errors) host.stderr.write(`${inspect(error)}\n`);
}

function metaOf({ host, runId, startedAt, warnings }: Answering): RunMeta {
  return { runId, durationMs: host.now() - startedAt, warnings: [...warnings] };
}

function writeFailure(error: CatalogError, answering: Answering): Envelope {
  const envelope: Envelope = { ok: false, error, meta: metaOf(answering) };
  writeEnvelope(envelope, answering.host);
  return envelope;
}

/** Writes what a settled Run answers and sets the exit code; `confirmAnswer` then says whether a success arrived. */
export async function writeAnswer(settled: Settled, answering: Answering): Promise<RunReport> {
  const { cli, host, runId, debug, warnings, report } = answering;
  if (debug) await printErrors(settled, host);
  const artifacts = settled.artifacts ?? [];
  switch (settled.kind) {
    case "printed": {
      if (settled.text !== null) host.stdout.write(`${settled.text}\n`);
      if (settled.verbose) {
        for (const warning of warnings) host.stderr.write(`${JSON.stringify({ warning })}\n`);
      }
      host.setExitCode(SUCCESS_EXIT_CODE);
      return { envelope: null, artifacts };
    }
    case "success": {
      const meta = { ...metaOf(answering), ...settled.meta };
      const envelope: Envelope = { ok: true, ...settled.result, meta };
      const line = `${JSON.stringify(envelope)}\n`;
      const { limit, standing } = settled;
      if (limit === null || sizeOf(line) <= limit) {
        writeEnvelope(envelope, host);
        return { envelope, artifacts };
      }
      const workspace = { cliName: cli.name, env: host.env, cwd: host.cwd, runId };
      const budget = { ...standing, limit };
      const kept = await keepOversized(line, budget, workspace, artifacts, report);
      return { envelope: writeFailure(kept.error, answering), artifacts: kept.artifacts };
    }
    case "failure":
      return { envelope: writeFailure(settled.error, answering), artifacts };
    case "fault": {
      const envelope = writeFailure(settled.error, answering);
      return { envelope, artifacts, thrown: settled.thrown };
    }
  }
}

/** Waits until stdout has taken a success, and answers with a failure instead when it was lost. */
export async function confirmAnswer(
  written: RunReport,
  settled: Settled,
  answering: Answering,
): Promise<RunReport> {
  if (!("standing" in settled) || written.envelope?.ok === false) return written;
  const lost = await lostAnswer(answering.host, settled.standing);
  return lost === null ? written : { ...written, envelope: writeFailure(lost, answering) };
}

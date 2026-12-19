import { resolveCommand } from "../command-tree/resolve.ts";
import type { Cli } from "../definition/define.ts";
import { discover, findDiscoveryFlag } from "../discovery/discovery.ts";
import {
  type CatalogError,
  type DiscoveryEnvelope,
  type Envelope,
  internalError,
  unknownCommand,
  writeEnvelope,
} from "../envelope/envelope.ts";
import type { Host } from "../host/host.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly thrown?: unknown;
};

type Settled =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly error: CatalogError; readonly thrown?: unknown };

async function execute(cli: Cli, argv: readonly string[]): Promise<Settled> {
  const resolution = resolveCommand(cli.commands, argv);
  if (resolution.kind === "unknown") {
    return { ok: false, error: unknownCommand(resolution.message, resolution.candidates) };
  }
  try {
    const { default: command } = await resolution.load();
    const parsed = command.output.safeParse(await command.run());
    if (parsed.success) return { ok: true, data: parsed.data };
    return { ok: false, error: internalError(resolution.path), thrown: parsed.error };
  } catch (thrown) {
    return { ok: false, error: internalError(resolution.path), thrown };
  }
}

/** Runs one CLI invocation on a Host, writes its Envelope and sets the exit code. */
export async function runPipeline(cli: Cli, host: Host): Promise<RunReport> {
  const flag = findDiscoveryFlag(host.argv);
  if (flag !== undefined) return discover(flag, cli, host);
  const startedAt = host.now();
  const runId = host.runId();
  const settled = await execute(cli, host.argv);
  const meta = { runId, durationMs: host.now() - startedAt, warnings: [] };
  const envelope: Envelope = settled.ok
    ? { ok: true, data: settled.data, meta }
    : { ok: false, error: settled.error, meta };
  writeEnvelope(envelope, host);
  return !settled.ok && "thrown" in settled ? { envelope, thrown: settled.thrown } : { envelope };
}

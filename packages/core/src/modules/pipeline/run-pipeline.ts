import { bindInput } from "../binding/binding.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import type { Cli } from "../definition/define.ts";
import {
  type CatalogError,
  type Envelope,
  internalError,
  invalidInput,
  unknownCommand,
  writeEnvelope,
} from "../envelope/envelope.ts";
import type { Host } from "../host/host.ts";

export type RunReport = { readonly envelope: Envelope; readonly thrown?: unknown };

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
    const bound = bindInput(command.input ?? {}, command.cli, resolution.rest);
    if (!bound.ok) return { ok: false, error: invalidInput(resolution.path, bound.issues) };
    const parsed = command.output.safeParse(await command.run({ input: bound.input }));
    if (parsed.success) return { ok: true, data: parsed.data };
    return { ok: false, error: internalError(resolution.path), thrown: parsed.error };
  } catch (thrown) {
    return { ok: false, error: internalError(resolution.path), thrown };
  }
}

/** Runs one CLI invocation on a Host, writes its Envelope and sets the exit code. */
export async function runPipeline(cli: Cli, host: Host): Promise<RunReport> {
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

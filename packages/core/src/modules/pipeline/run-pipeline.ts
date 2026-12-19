import { inspect } from "node:util";

import { z } from "zod";

import { type Bound, bindInput } from "../binding/binding.ts";
import { resolveCommand } from "../command-tree/resolve.ts";
import type { Cli, Execution, LoadedCommand } from "../definition/define.ts";
import { discover, findDiscoveryFlag } from "../discovery/discovery.ts";
import {
  type CatalogError,
  defaultMessageOf,
  deriveStrategy,
  mayHaveApplied,
  type Outcome,
} from "../envelope/catalog.ts";
import {
  catalogError,
  type DiscoveryEnvelope,
  type Envelope,
  invalidInput,
  writeEnvelope,
} from "../envelope/envelope.ts";
import { type Failed, isFailed } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";
import { type Delivery, deliverContent } from "../schema/deliver.ts";
import { errorCode, type FileRef, openWorkspace, refFile } from "../workspace/workspace.ts";

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly artifacts: readonly FileRef[];
  readonly thrown?: unknown;
};

type Settled =
  | { readonly ok: true; readonly data: unknown; readonly artifacts?: readonly FileRef[] }
  | { readonly ok: false; readonly error: CatalogError; readonly artifacts?: readonly FileRef[] }
  | {
      readonly ok: false;
      readonly error: CatalogError;
      readonly thrown: unknown;
      readonly debug: boolean;
      readonly artifacts?: readonly FileRef[];
    };

const DEBUG_FLAG = "--debug";
const END_OF_FLAGS = "--";

function internal(
  path: string,
  outcome: Outcome,
  execution: Execution | undefined,
  thrown: unknown,
  debug: boolean,
): Settled {
  const error = catalogError({
    code: "INTERNAL",
    message: `Unexpected error in ${path}`,
    outcome,
    strategy: deriveStrategy("INTERNAL", outcome, execution),
    details: null,
  });
  return { ok: false, error, thrown, debug };
}

function thrownOutcome(execution: Execution): Outcome {
  return execution.effect === "read" ? "not_applied" : "unknown";
}

function succeededOutcome(execution: Execution): Outcome {
  return execution.effect === "read" ? "not_applied" : "applied";
}

function misuseOf(command: LoadedCommand, failed: Failed): string | null {
  const { code, outcome, strategy } = failed;
  const { effect, idempotency } = command.execution;
  if (!command.errors.includes(code)) {
    return `fail('${code}') needs '${code}' in the command's errors`;
  }
  if (effect === "read" && mayHaveApplied(outcome)) {
    return `fail('${code}') on a read command cannot report outcome '${outcome}'`;
  }
  if (strategy === "retry" && mayHaveApplied(outcome) && idempotency !== "natural") {
    return `fail('${code}') cannot advise retry after outcome '${outcome}' unless idempotency is natural`;
  }
  return null;
}

function declaredFailure(
  path: string,
  command: LoadedCommand,
  failed: Failed,
  debug: boolean,
): Settled {
  const misuse = misuseOf(command, failed);
  if (misuse !== null) {
    return internal(
      path,
      thrownOutcome(command.execution),
      command.execution,
      new TypeError(misuse),
      debug,
    );
  }
  const { code, details, message, outcome, strategy } = failed;
  const error = catalogError({
    code,
    message: message ?? defaultMessageOf(code),
    outcome,
    strategy: strategy ?? deriveStrategy(code, outcome, command.execution),
    details,
  });
  return { ok: false, error };
}

type Delivered = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly path: string;
  readonly command: LoadedCommand;
  readonly debug: boolean;
};

async function deliver(run: Delivered, data: unknown): Promise<Settled> {
  const { cli, host, runId, path, command, debug } = run;
  const workspace = openWorkspace({ cliName: cli.name, env: host.env, cwd: host.cwd, runId });
  const fallbackName = path.replaceAll(" ", "-");
  const outcome = succeededOutcome(command.execution);
  let delivered: Delivery;
  try {
    delivered = await deliverContent(command.output, data, { workspace, fallbackName });
  } catch (thrown) {
    return internal(path, outcome, command.execution, thrown, debug);
  }
  if (delivered.ok) return delivered;
  if (delivered.failure === "content_failed") {
    return internal(path, outcome, command.execution, delivered.cause, debug);
  }
  const code = errorCode(delivered.cause);
  const error = catalogError({
    code: "ARTIFACT_WRITE_FAILED",
    message: `Could not write the Artifact '${delivered.name}'${code === undefined ? "" : ` (${code})`}`,
    outcome,
    strategy: deriveStrategy("ARTIFACT_WRITE_FAILED", outcome, command.execution),
    details: null,
  });
  return { ok: false, error, artifacts: delivered.artifacts };
}

async function execute(cli: Cli, host: Host, runId: string): Promise<Settled> {
  const resolution = resolveCommand(cli.commands, host.argv);
  if (resolution.kind === "unknown") {
    const error = catalogError({
      code: "UNKNOWN_COMMAND",
      message: resolution.message,
      outcome: "not_started",
      strategy: deriveStrategy("UNKNOWN_COMMAND", "not_started", undefined),
      details: { candidates: resolution.candidates },
    });
    return { ok: false, error };
  }
  const { path } = resolution;
  let command: LoadedCommand;
  let bound: Bound;
  try {
    ({ default: command } = await resolution.load());
    bound = await bindInput(command.input ?? {}, command.cli, resolution.rest, host);
  } catch (thrown) {
    return internal(path, "not_started", undefined, thrown, debugWithoutBinding(resolution.rest));
  }
  const { debug } = bound.framework;
  if (!bound.ok) return { ok: false, error: invalidInput(path, bound.issues) };
  let returned: unknown;
  try {
    returned = await command.run({
      input: bound.input,
      artifacts: { ref: async (file) => refFile(file, host.cwd) },
    });
  } catch (thrown) {
    return internal(path, thrownOutcome(command.execution), command.execution, thrown, debug);
  }
  if (isFailed(returned)) return declaredFailure(path, command, returned, debug);
  const parsed = z.safeParse(command.output, returned);
  if (parsed.success) return deliver({ cli, host, runId, path, command, debug }, parsed.data);
  return internal(
    path,
    succeededOutcome(command.execution),
    command.execution,
    parsed.error,
    debug,
  );
}

function debugWithoutBinding(argv: readonly string[]): boolean {
  const end = argv.indexOf(END_OF_FLAGS);
  return (end === -1 ? argv : argv.slice(0, end)).includes(DEBUG_FLAG);
}

/** Runs one CLI invocation on a Host, writes its Envelope and sets the exit code. */
export async function runPipeline(cli: Cli, host: Host): Promise<RunReport> {
  const flag = findDiscoveryFlag(host.argv);
  if (flag !== undefined) return { ...discover(flag, cli, host), artifacts: [] };
  const startedAt = host.now();
  const runId = host.runId();
  const settled = await execute(cli, host, runId);
  const meta = { runId, durationMs: host.now() - startedAt, warnings: [] };
  const artifacts = settled.artifacts ?? [];
  if (settled.ok) {
    const envelope: Envelope = { ok: true, data: settled.data, meta };
    writeEnvelope(envelope, host);
    return { envelope, artifacts };
  }
  const envelope: Envelope = { ok: false, error: settled.error, meta };
  if (!("thrown" in settled)) {
    writeEnvelope(envelope, host);
    return { envelope, artifacts };
  }
  if (settled.debug) host.stderr.write(`${inspect(settled.thrown)}\n`);
  writeEnvelope(envelope, host);
  return { envelope, artifacts, thrown: settled.thrown };
}

import { inspect } from "node:util";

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

export type RunReport = {
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly thrown?: unknown;
};

type Settled =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly error: CatalogError; readonly thrown?: unknown };

const DEBUG_FLAG = "--debug";
const END_OF_FLAGS = "--";

function internal(
  path: string,
  outcome: Outcome,
  execution: Execution | undefined,
  thrown: unknown,
): Settled {
  const error = catalogError({
    code: "INTERNAL",
    message: `Unexpected error in ${path}`,
    outcome,
    strategy: deriveStrategy("INTERNAL", outcome, execution),
    details: null,
  });
  return { ok: false, error, thrown };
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

function declaredFailure(path: string, command: LoadedCommand, failed: Failed): Settled {
  const misuse = misuseOf(command, failed);
  if (misuse !== null) {
    return internal(
      path,
      thrownOutcome(command.execution),
      command.execution,
      new TypeError(misuse),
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

async function execute(cli: Cli, host: Host): Promise<Settled> {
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
    bound = await bindInput(command.input ?? {}, command.cli, withoutDebug(resolution.rest), host);
  } catch (thrown) {
    return internal(path, "not_started", undefined, thrown);
  }
  if (!bound.ok) return { ok: false, error: invalidInput(path, bound.issues) };
  let returned: unknown;
  try {
    returned = await host.runHandler(() => command.run({ input: bound.input }));
  } catch (thrown) {
    return internal(path, thrownOutcome(command.execution), command.execution, thrown);
  }
  if (isFailed(returned)) return declaredFailure(path, command, returned);
  const parsed = command.output.safeParse(returned);
  if (parsed.success) return { ok: true, data: parsed.data };
  return internal(path, succeededOutcome(command.execution), command.execution, parsed.error);
}

function withoutDebug(argv: readonly string[]): readonly string[] {
  const end = argv.indexOf(END_OF_FLAGS);
  const flags = end === -1 ? argv : argv.slice(0, end);
  const rest = end === -1 ? [] : argv.slice(end);
  return [...flags.filter((token) => token !== DEBUG_FLAG), ...rest];
}

function wantsDebug(argv: readonly string[]): boolean {
  const end = argv.indexOf(END_OF_FLAGS);
  return (end === -1 ? argv : argv.slice(0, end)).includes(DEBUG_FLAG);
}

/** Runs one CLI invocation on a Host, writes its Envelope and sets the exit code. */
export async function runPipeline(cli: Cli, host: Host): Promise<RunReport> {
  const flag = findDiscoveryFlag(host.argv);
  if (flag !== undefined) return discover(flag, cli, host);
  const startedAt = host.now();
  const runId = host.runId();
  const settled = await execute(cli, host);
  const meta = { runId, durationMs: host.now() - startedAt, warnings: [] };
  if (settled.ok) {
    const envelope: Envelope = { ok: true, data: settled.data, meta };
    writeEnvelope(envelope, host);
    return { envelope };
  }
  const envelope: Envelope = { ok: false, error: settled.error, meta };
  if (!("thrown" in settled)) {
    writeEnvelope(envelope, host);
    return { envelope };
  }
  if (wantsDebug(host.argv)) host.stderr.write(`${inspect(settled.thrown)}\n`);
  writeEnvelope(envelope, host);
  return { envelope, thrown: settled.thrown };
}

import type { DeliveryMode } from "../../binding/binding.ts";
import type { Cli } from "../../definition/define.ts";
import type { CatalogError } from "../../envelope/catalog.ts";
import { catalogError, type CollectionMeta } from "../../envelope/envelope.ts";
import type { Host } from "../../host/host.ts";
import { isContent, writable } from "../../schema/content.ts";
import { type Delivery, deliverContent } from "../../schema/deliver.ts";
import { valueText } from "../../schema/value-path.ts";
import { errorCode, type FileRef, openCallerFile } from "../../workspace/workspace.ts";
import { type Budget, DEFAULT_OUTPUT_BUDGET } from "./budget.ts";
import { cleanUp, destinationOf } from "./destination.ts";
import { jsonLines, type Keep, type Listed, walkPages } from "./pages.ts";
import {
  returnedFailure,
  fault,
  printed,
  type Running,
  type Settled,
  stopped,
  strategyOf,
} from "./settled.ts";
import { withSpool } from "./spool.ts";
import { outcomeOf, type Stage } from "./stage.ts";

export function budgetOf(cli: Cli, running: Running, stage: Stage): Budget {
  const { command, keyGiven } = running;
  return {
    limit: cli.outputBudget ?? DEFAULT_OUTPUT_BUDGET,
    outcome: outcomeOf(stage, command.execution),
    execution: command.execution,
    keyGiven,
  };
}

export type Delivered = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly running: Running;
  readonly mode: DeliveryMode;
};

function settleDelivered(run: Delivered, data: unknown, artifacts: readonly FileRef[]): Settled {
  const { cli, host, running, mode } = run;
  if (mode.kind !== "value") {
    const budget = mode.kind === "envelope" ? budgetOf(cli, running, "deliver") : null;
    return { kind: "success", result: { data }, artifacts, budget };
  }
  let text: string | null;
  try {
    text = valueText(JSON.parse(JSON.stringify(data)), mode.path);
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  }
  if (text !== null) host.stdout.write(`${text}\n`);
  return printed(running, artifacts);
}

function chunkBytes(chunk: unknown): string | Uint8Array {
  if (typeof chunk === "string" || chunk instanceof Uint8Array) return chunk;
  throw new TypeError("--output - expected the stream to yield bytes or text");
}

async function writeToStdout(run: Delivered, data: unknown): Promise<Settled> {
  const { host, running } = run;
  try {
    if (!isContent(data)) throw new TypeError("--output - expected the output to be Content");
    const written = writable(data);
    if (written instanceof Uint8Array) host.stdout.write(written);
    else for await (const chunk of written) host.stdout.write(chunkBytes(chunk));
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  }
  return printed(running, []);
}

export async function deliver(run: Delivered, data: unknown): Promise<Settled> {
  const { running, mode } = run;
  if (mode.kind === "stdout") return writeToStdout(run, data);
  const { path, command } = running;
  const { destination, references, named } = destinationOf(run.cli.name, run.host, run.runId, mode);
  const fallbackName = path.replaceAll(" ", "-");
  let delivered: Delivery;
  try {
    delivered = await deliverContent(command.output, data, {
      destination,
      fallbackName,
      references,
    });
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  } finally {
    await cleanUp(destination, running.report);
  }
  if (delivered.ok) {
    return settleDelivered(run, delivered.data, mode.kind === "file" ? [] : delivered.artifacts);
  }
  if (delivered.failure === "content_failed") return fault(running, "deliver", delivered.cause);
  const artifacts = mode.kind === "file" ? [] : delivered.artifacts;
  return {
    kind: "failure",
    error: writeFailed(running, named(delivered.name), delivered.cause),
    artifacts,
  };
}

function writeFailed(running: Running, target: string, cause: unknown): CatalogError {
  const outcome = outcomeOf("deliver", running.command.execution);
  const code = errorCode(cause);
  return catalogError({
    code: "ARTIFACT_WRITE_FAILED",
    message: `Could not write ${target}${code === undefined ? "" : ` (${code})`}`,
    outcome,
    strategy: strategyOf(running, "ARTIFACT_WRITE_FAILED", outcome),
    details: null,
  });
}

const JSONL_MEDIA_TYPE = "application/x-ndjson";
const JSONL_NAME = "items.jsonl";

type Gathered =
  | { readonly ok: true; readonly meta: CollectionMeta }
  | { readonly ok: false; readonly settled: Settled };

async function gather(run: Delivered, listed: Listed, keep: Keep): Promise<Gathered> {
  const { host, running } = run;
  const { command } = running;
  const walked = await walkPages({
    ...listed,
    stop: () => stopped(running, { outcome: outcomeOf("run", command.execution) }),
    call: async (pageArgs) =>
      host.runHandler(async () => running.cancellation.wait(() => command.run(pageArgs))),
    keep,
  });
  if (walked.ok) return walked;
  if (walked.kind === "stopped") return walked;
  if (walked.kind === "failed") {
    return {
      ok: false,
      settled: await returnedFailure(running, "run", walked.failed, walked.flags),
    };
  }
  const stage = walked.kind === "thrown" ? "run" : "deliver";
  return { ok: false, settled: fault(running, stage, walked.thrown) };
}

async function spoolToStdout(run: Delivered, listed: Listed): Promise<Settled> {
  const { host, running } = run;
  try {
    return await withSpool(host.tmpdir, async (spool) => {
      const gathered = await gather(run, listed, async (items) => spool.append(jsonLines(items)));
      if (!gathered.ok) return gathered.settled;
      await spool.drain((chunk) => host.stdout.write(chunk));
      return printed(running, []);
    });
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  }
}

export async function list(run: Delivered, listed: Listed): Promise<Settled> {
  const { cli, host, runId, running, mode } = run;
  if (mode.kind === "stdout" && listed.listing.paging?.all === true) {
    return spoolToStdout(run, listed);
  }
  const items: unknown[] = [];
  const gathered = await gather(run, listed, async (page) => {
    items.push(...page);
  });
  if (!gathered.ok) return gathered.settled;
  const { meta } = gathered;
  if (mode.kind === "stdout") {
    host.stdout.write(jsonLines(items));
    return printed(running, []);
  }
  if (mode.kind === "file") {
    const destination = openCallerFile(mode.path, runId);
    const written = await destination.write(JSONL_NAME, jsonLines(items), JSONL_MEDIA_TYPE);
    await cleanUp(destination, running.report);
    if (!written.ok) {
      return {
        kind: "failure",
        error: writeFailed(running, `--output ${mode.path}`, written.cause),
      };
    }
    return {
      kind: "success",
      result: { data: written.ref },
      meta,
      artifacts: [],
      budget: null,
    };
  }
  const budget = budgetOf(cli, running, "deliver");
  return { kind: "success", result: { data: items }, meta, artifacts: [], budget };
}

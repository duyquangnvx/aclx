import type { DeliveryMode } from "../../binding/binding.ts";
import type { Cli } from "../../definition/define.ts";
import type { CatalogError } from "../../envelope/catalog.ts";
import { catalogError, type CollectionMeta } from "../../envelope/envelope.ts";
import type { Host } from "../../host/host.ts";
import { isContent, isFileRef, writable } from "../../schema/content.ts";
import { type Delivery, deliverContent } from "../../schema/deliver.ts";
import { valueText } from "../../schema/value-path.ts";
import {
  type AbsolutePath,
  errorCode,
  type FileRef,
  openCallerFile,
} from "../../workspace/workspace.ts";
import { callApp } from "./app-code.ts";
import { DEFAULT_OUTPUT_BUDGET } from "./budget.ts";
import { stdoutLost } from "./cause.ts";
import { cleanUp, destinationOf } from "./destination.ts";
import { jsonLines, type Keep, type Listed, walkPages } from "./pages.ts";
import {
  returnedFailure,
  fault,
  type Running,
  type Settled,
  standingIn,
  stoppedIn,
  strategyOf,
  voided,
  voidedByNow,
} from "./settled.ts";
import { openSpool, type Spool } from "./spool.ts";
import { outcomeOf } from "./stage.ts";

export function outputBudgetOf(cli: Cli): number {
  return cli.outputBudget ?? DEFAULT_OUTPUT_BUDGET;
}

export type Delivered = {
  readonly cli: Cli;
  readonly host: Host;
  readonly runId: string;
  readonly running: Running;
  readonly mode: DeliveryMode;
};

function settleDelivered(run: Delivered, data: unknown, artifacts: readonly FileRef[]): Settled {
  const { cli, running, mode } = run;
  const standing = standingIn(running, "deliver");
  if (mode.kind !== "value") {
    const limit = mode.kind === "envelope" ? outputBudgetOf(cli) : null;
    return { kind: "success", result: { data }, artifacts, standing, limit };
  }
  let text: string | null;
  try {
    text = valueText(JSON.parse(JSON.stringify(data)), mode.path);
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  }
  return { kind: "printed", text, artifacts, standing, verbose: running.verbose };
}

function chunkBytes(chunk: unknown): string | Uint8Array {
  if (typeof chunk === "string" || chunk instanceof Uint8Array) return chunk;
  throw new TypeError("--output - expected the stream to yield bytes or text");
}

const PIECE_LENGTH = 64 * 1024;

type Payload = {
  readonly chunks: Iterable<unknown> | AsyncIterable<unknown>;
  readonly heldInFull: boolean;
};

function* pieces(bytes: Uint8Array): Generator<Uint8Array> {
  for (let start = 0; start < bytes.length; start += PIECE_LENGTH) {
    yield bytes.subarray(start, start + PIECE_LENGTH);
  }
}

function payloadOf(data: unknown): Payload {
  if (!isContent(data)) throw new TypeError("--output - expected the output to be Content");
  const written = writable(data);
  if (written instanceof Uint8Array) return { chunks: pieces(written), heldInFull: true };
  return { chunks: written, heldInFull: isFileRef(data) };
}

async function print(run: Delivered, open: () => Payload): Promise<Settled> {
  const { host, running } = run;
  void host.stdout.failed.then((failure) => {
    running.cancellation.cancel(stdoutLost(failure));
  });
  const send = async (): Promise<Settled> => {
    const { chunks, heldInFull } = open();
    for await (const chunk of chunks) {
      const bytes = chunkBytes(chunk);
      await host.stdout.drained();
      running.cancellation.over.throwIfAborted();
      const stop = heldInFull ? voided(running, "deliver") : stoppedIn(running, "deliver");
      if (stop !== null) return stop;
      host.stdout.write(bytes);
    }
    const standing = standingIn(running, "deliver");
    return { kind: "printed", text: null, artifacts: [], standing, verbose: running.verbose };
  };
  try {
    return await running.cancellation.wait(send);
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  }
}

export async function deliver(run: Delivered, data: unknown): Promise<Settled> {
  const { cli, host, runId, running, mode } = run;
  if (mode.kind === "stdout") return print(run, () => payloadOf(data));
  const { path, command, cancellation } = running;
  const chosen = destinationOf(cli.name, host, runId, mode, cancellation.over);
  const { destination, references, named } = chosen;
  const fallbackName = path.replaceAll(" ", "-");
  let delivered: Delivery;
  try {
    delivered = await cancellation.wait(async () =>
      deliverContent(command.output, data, { destination, fallbackName, references }),
    );
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  } finally {
    await cleanUp(destination, running.report, cancellation);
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
    stop: () => stoppedIn(running, "run"),
    call: async (pageArgs) => callApp(host, running.cancellation, () => command.run(pageArgs)),
    keep,
  });
  if (walked.ok) {
    const unsound = await voidedByNow(running, "run", host);
    return unsound === null ? walked : { ok: false, settled: unsound };
  }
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
  const { cancellation } = running;
  let spool: Spool;
  try {
    spool = await cancellation.wait(async () => openSpool(host.tmpdir));
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  }
  try {
    const gathered = await gather(run, listed, async (items) =>
      cancellation.wait(async () => spool.append(jsonLines(items))),
    );
    return gathered.ok
      ? await print(run, () => ({ chunks: spool.chunks(), heldInFull: true }))
      : gathered.settled;
  } finally {
    await cleanUp(spool, running.report, cancellation);
  }
}

async function itemsToFile(
  { runId, running }: Delivered,
  path: AbsolutePath,
  items: readonly unknown[],
  meta: CollectionMeta,
): Promise<Settled> {
  const { cancellation, report } = running;
  const destination = openCallerFile(path, runId, cancellation.over);
  try {
    const written = await cancellation.wait(async () =>
      destination.write(JSONL_NAME, jsonLines(items), JSONL_MEDIA_TYPE),
    );
    if (!written.ok) {
      const error = writeFailed(running, `--output ${path}`, written.cause);
      return { kind: "failure", error };
    }
    const standing = standingIn(running, "deliver");
    const result = { data: written.ref };
    return { kind: "success", result, meta, artifacts: [], standing, limit: null };
  } catch (thrown) {
    return fault(running, "deliver", thrown);
  } finally {
    await cleanUp(destination, report, cancellation);
  }
}

export async function list(run: Delivered, listed: Listed): Promise<Settled> {
  const { cli, running, mode } = run;
  if (mode.kind === "stdout" && listed.listing.paging?.all === true) {
    return spoolToStdout(run, listed);
  }
  const items: unknown[] = [];
  const gathered = await gather(run, listed, async (page) => {
    items.push(...page);
  });
  if (!gathered.ok) return gathered.settled;
  const { meta } = gathered;
  if (mode.kind === "stdout")
    return print(run, () => ({ chunks: pieces(jsonLines(items)), heldInFull: true }));
  if (mode.kind === "file") return itemsToFile(run, mode.path, items, meta);
  const standing = standingIn(running, "deliver");
  const limit = outputBudgetOf(cli);
  return { kind: "success", result: { data: items }, meta, artifacts: [], standing, limit };
}

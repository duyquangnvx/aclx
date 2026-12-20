import { z } from "zod";
import { createReadStream } from "node:fs";
import { mkdtemp, writeFile, rm, readFile, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

const timeoutMs = z.int().positive();
const finding = z.discriminatedUnion("verdict", [
  z.strictObject({ stepId: z.string(), verdict: z.literal("applied") }),
  z.strictObject({ stepId: z.string(), verdict: z.literal("not_applied") }),
  z.strictObject({
    stepId: z.string(),
    verdict: z.literal("inconclusive"),
    cause: z.enum([
      "pending",
      "not_visible",
      "ambiguous",
      "insufficient_evidence",
      "conflicting_evidence",
    ]),
    retryAfterMs: z.int().nonnegative().optional(),
  }),
]);
function checkBatch(
  ids: readonly string[],
  raw: unknown,
): readonly z.output<typeof finding>[] | "INTERNAL" {
  const checked = z.array(finding).length(ids.length).safeParse(raw);
  if (
    !checked.success ||
    !ids.every((id) => checked.data.filter((item) => item.stepId === id).length === 1)
  )
    return "INTERNAL";
  return checked.data;
}

const advice = z.strictObject({
  strategy: z.enum([
    "none",
    "manual",
    "reconcile",
    "retry",
    "retry_same_key",
    "resume",
    "correct_input",
  ]),
  operation: z.string(),
});
type Advice = z.output<typeof advice>;
function guardAdvice(
  raw: unknown,
  allowed: readonly Advice[],
  fallback: Advice,
): { recovery: Advice; warning: boolean } {
  const override = advice.safeParse(raw);
  const found =
    override.success &&
    allowed.find(
      (item) =>
        item.strategy === override.data.strategy && item.operation === override.data.operation,
    );
  return found ? { recovery: found, warning: false } : { recovery: fallback, warning: true };
}
const target = z.looseObject({
  execution: z.looseObject({ effect: z.literal("read") }),
  input: z.unknown(),
  default: z.looseObject({
    input: z.unknown(),
    execution: z.looseObject({ effect: z.literal("read") }),
  }),
});
function canSuggest(
  module: unknown,
  schema: z.ZodType,
  raw: unknown,
  safeToShow: boolean,
): boolean {
  const result = target.safeParse(module);
  return (
    result.success &&
    result.data.input !== undefined &&
    result.data.input === result.data.default.input &&
    schema.safeParse(raw).success &&
    safeToShow
  );
}
const fallback = { strategy: "manual", operation: "original" } as const;
const input = { id: z.string() };
const read = { execution: { effect: "read" }, input };
const secret = z.string().min(1);
declare const compare: (
  originalField: string,
  value: string,
) => "compatible" | "incompatible" | "indeterminate";
export function resuppliedSecret(value: unknown): string | undefined {
  const parsed = secret.safeParse(value);
  return parsed.success && compare("secret", parsed.data) === "compatible"
    ? parsed.data
    : undefined;
}

async function sources(): Promise<readonly string[]> {
  const dir = await mkdtemp(join(tmpdir(), "aclx-prototype-"));
  try {
    const path = join(dir, "original"),
      snapshot = join(dir, "snapshot");
    await writeFile(path, "first");
    const lazy = (): Promise<string> => readFile(path, "utf8");
    await copyFile(path, snapshot);
    const stream = (): AsyncIterable<Uint8Array> => createReadStream(snapshot);
    const before = await text(stream());
    await writeFile(path, "replacement");
    return [before, await text(stream()), await lazy()];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
async function late(signal: AbortSignal): Promise<{ id: string; cancelled: boolean }> {
  const receipt = await Promise.resolve({ id: "ZT-1" });
  return { ...receipt, cancelled: signal.aborted };
}
const caller = new AbortController();
const pending = late(caller.signal);
caller.abort();
const applied = { stepId: "video", verdict: "applied" };
const uncertain = { stepId: "playlist", verdict: "inconclusive" };
const targets = ["video", "playlist"];
const module = { ...read, default: read };
const output = {
  validTimeouts: [0, 1.5, 30000, Number.MAX_SAFE_INTEGER + 1].map(
    (value) => timeoutMs.safeParse(value).success,
  ),
  missingReason: checkBatch(targets, [applied, uncertain]),
  duplicate: checkBatch(targets, [applied, applied]),
  outside: checkBatch(targets, [applied, { stepId: "extra", verdict: "applied" }]),
  incomplete: checkBatch(targets, [applied]),
  commitTogether: checkBatch(targets, [applied, { ...uncertain, cause: "pending" }]),
  expiredProtection: guardAdvice(
    { strategy: "retry_same_key", operation: "original" },
    [fallback],
    fallback,
  ),
  next: [module, { ...module, default: { ...read, execution: { effect: "write" } } }].map((item) =>
    canSuggest(item, z.strictObject(input), { id: "ZT-1" }, true),
  ),
  reads: await sources(),
  late: await pending,
};
process.stdout.write(JSON.stringify(output, null, 2) + "\n");

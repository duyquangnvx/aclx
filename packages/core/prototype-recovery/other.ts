import { z } from "zod";
import { randomUUID } from "node:crypto";
import { t, type IdempotencyKey } from "@aclx/core";
import { defineCommand, fail } from "./contract.ts";

export const local = defineCommand({
  description: "Replace a machine-local value",
  input: { secret: z.string().min(1) },
  output: z.boolean(),
  execution: { effect: "destructive", idempotency: "none" },
  errors: [],
  recovery: { scope: "none", reconcile: "none" },
  async run({ input, deps, signal }) {
    return deps.rotateLocalValue(input.secret, signal);
  },
});

const packSchema = z.strictObject({ edition: z.string(), language: z.string() });
const languagePack = t.defineType<z.output<typeof packSchema>>({
  name: "language-pack",
  input: {
    wire: z.string().min(1),
    async resolve(path, io) {
      const file = await io.open(path);
      if (!file.ok) return file;
      const document: unknown = JSON.parse(new TextDecoder().decode(await file.source.bytes()));
      return { ok: true, source: packSchema.parse(document) };
    },
    represent: (source) => ({ edition: source.edition, language: source.language }),
  },
});

const terms = z.strictObject({ currency: z.enum(["USD", "EUR"]) });
const providerEvidence = z.strictObject({
  namespace: z.string(),
  actor: z.string(),
  target: z.string(),
  region: z.string(),
  requestRef: z.string(),
  validUntil: z.iso.datetime(),
  basis: z.literal("provider-contract"),
});
type Evidence = z.output<typeof providerEvidence>;
declare function prepareOffer(
  target: string,
  currency: string,
  pack: z.output<typeof packSchema>,
  signal: AbortSignal,
): Promise<Evidence>;
declare function verifyCoverage(
  key: IdempotencyKey,
  original: Evidence,
  proposed: Evidence,
  signal: AbortSignal,
): Promise<"protected" | "unprotected">;
declare function send(
  key: IdempotencyKey,
  offer: Evidence,
  signal: AbortSignal,
): Promise<string | undefined>;

export const publish = defineCommand({
  description: "Publish a localized offer",
  input: { project: z.string(), pack: languagePack },
  output: z.string(),
  execution: { effect: "write", idempotency: "keyed" },
  errors: ["UNAVAILABLE"],
  recovery: {
    inputVersion: 3,
    dataVersion: 1,
    retain: ["project"],
    inspect: [],
    scope: ({ deps, input, signal }) => deps.project(input.project, signal),
    business: { schema: terms, resolve: ({ deps }) => terms.parse({ currency: deps.currency }) },
    evidence: providerEvidence,
    prepare: ({ input, business, signal }) =>
      prepareOffer(input.project, business.currency, input.pack, signal),
    protection: ({ idempotencyKey, original, proposed, signal }) =>
      verifyCoverage(idempotencyKey, original, proposed, signal),
    reconcile: "none",
  },
  async run({ idempotencyKey, evidence, signal }) {
    return (
      (await send(idempotencyKey, evidence, signal)) ??
      fail("UNAVAILABLE", { cause: "network", strategy: "retry_same_key" })
    );
  },
});

declare function reserve(project: string, signal: AbortSignal): Promise<string>;
declare function describeReservation(reservation: string, signal: AbortSignal): Promise<Evidence>;
export const release = defineCommand({
  description: "Reserve and publish",
  input: { project: z.string() },
  output: z.string(),
  execution: { effect: "write", idempotency: "none" },
  errors: ["UNAVAILABLE"],
  recovery: {
    inputVersion: 1,
    dataVersion: 1,
    retain: ["project"],
    inspect: [],
    scope: ({ deps, input, signal }) => deps.project(input.project, signal),
    reconcile: "none",
    steps: {
      reserve: { idempotency: "none", needs: ["project"], evidence: z.null(), data: z.string() },
      publish: { idempotency: "keyed", needs: [], evidence: providerEvidence, data: z.string() },
    },
    required: () => ["reserve", "publish"] as const,
  },
  async run({ step }) {
    const slot = await step("reserve", {
      prepare: () => null,
      perform: ({ input, signal }) => reserve(input.project, signal),
    });
    if (slot.kind !== "done") return undefined;
    const result = await step("publish", {
      key: () => randomUUID(),
      prepare: ({ signal }) => describeReservation(slot.data, signal),
      protection: ({ idempotencyKey, original, proposed, signal }) =>
        verifyCoverage(idempotencyKey, original, proposed, signal),
      async perform({ idempotencyKey, evidence, signal }) {
        return (
          (await send(idempotencyKey, evidence, signal)) ??
          fail("UNAVAILABLE", { cause: "network" })
        );
      },
    });
    return result.kind === "done" ? result.data : undefined;
  },
});

import { z } from "zod";
import { command } from "./contract.ts";

const fields = z.strictObject({
  project: z.boolean().default(false),
  force: z.boolean().default(false),
});
const copy = z.strictObject({
  skill: z.literal("review"),
  harness: z.enum(["agents", "claude", "extra"]),
  directoryRef: z.string().min(1),
  sourceRevision: z.string().min(1),
});
const planOutput = z.strictObject({ copies: z.array(copy), conflicts: z.array(z.string()) });
const versionEvidence = z.strictObject({ expectedVersion: z.string() });
const data = z.strictObject({ verifiedRevision: z.string() });
type Copy = z.output<typeof copy>;
type Blocked = { kind: "blocked"; cause: string };

interface Installer {
  root(project: boolean, signal: AbortSignal): Promise<string>;
  plan(input: z.output<typeof fields>, signal: AbortSignal): Promise<z.input<typeof planOutput>>;
  checkRoot(project: boolean, signal: AbortSignal): Promise<boolean>;
  checkTarget(
    target: Copy,
    force: boolean,
    signal: AbortSignal,
  ): Promise<z.input<typeof versionEvidence> | Blocked>;
  installIfUnchanged(
    target: Copy,
    version: string,
    force: boolean,
    signal: AbortSignal,
  ): Promise<z.input<typeof data> | Blocked>;
  matchesOwnedCopy(target: Copy, signal: AbortSignal): Promise<boolean>;
}

command({
  input: fields,
  planOutput,
  plan: ({
    input,
    deps,
    signal,
  }: {
    input: z.output<typeof fields>;
    deps: Installer;
    signal: AbortSignal;
  }) => deps.plan(input, signal),
  execution: {
    effect: "destructive",
    idempotency: "natural",
    confirm: { needs: ["force"], check: (input) => input.force },
  },
  recovery: {
    dataVersion: 1,
    retain: ["project", "force"],
    scope: {
      needs: ["project"],
      resolve: ({ input, deps, signal }) => deps.root(input.project, signal),
    },
    common: ["project"],
    steps: {
      copy: {
        target: copy,
        needs: ["force"],
        idempotency: "natural",
        evidence: versionEvidence,
        data,
      },
    },
    required({ plan }) {
      if (plan.conflicts.length) return { kind: "blocked", cause: "CONFLICT" };
      return plan.copies.map((target) => ({
        name: "copy" as const,
        stepId: target.skill + ":" + target.harness,
        target,
      }));
    },
    async reconcile({ uncertain, deps, signal }) {
      return Promise.all(
        uncertain.map(async ({ stepId, target }) =>
          (await deps.matchesOwnedCopy(target, signal))
            ? ({ stepId, verdict: "applied" } as const)
            : ({ stepId, verdict: "inconclusive", cause: "insufficient_evidence" } as const),
        ),
      );
    },
  },
  async run({ required, step, ...shared }) {
    if (!(await shared.deps.checkRoot(shared.input.project, shared.signal)))
      return { kind: "blocked", cause: "Root unavailable" };
    const receipts: string[] = [];
    for (const ref of required("copy")) {
      const result = await step(ref, {
        prepare: ({ target, input, deps, signal }) => deps.checkTarget(target, input.force, signal),
        perform: ({ target, evidence, input, deps, signal }) =>
          deps.installIfUnchanged(target, evidence.expectedVersion, input.force, signal),
      });
      if (result.kind === "done") receipts.push(result.data.verifiedRevision);
    }
    return receipts;
  },
});

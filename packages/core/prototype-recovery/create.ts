import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineCommand, fail, next } from "./contract.ts";

const fields = {
  project: z.string().trim().toUpperCase().min(1),
  title: z.string().trim().min(1),
  description: z.string().optional(),
  priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"]).default("NONE"),
};
export { fields as input };
export default defineCommand({
  description: "Create an issue",
  input: fields,
  output: z.object({ key: z.string() }),
  execution: { effect: "write", idempotency: "none", timeoutMs: 30_000 },
  errors: ["UNAVAILABLE"],
  recovery: {
    inputVersion: 1,
    dataVersion: 1,
    retain: ["project"],
    inspect: ["project"],
    scope: ({ input, deps, signal }) => deps.project(input.project, signal),
    evidence: z.strictObject({ requestId: z.uuid() }),
    prepare: () => ({ requestId: randomUUID() }),
    async reconcile({ candidate, evidence, deps, signal }) {
      if (candidate && (await deps.receipt(evidence.requestId, candidate, signal)) === "linked")
        return { verdict: "applied" };
      return { verdict: "inconclusive", cause: "insufficient_evidence" };
    },
  },
  async run({ input, deps, evidence, signal }) {
    const created = await deps.create(input, evidence.requestId, signal);
    return (
      created ??
      fail("UNAVAILABLE", {
        cause: "network",
        strategy: "reconcile",
        command: next("issue list", { project: input.project }),
      })
    );
  },
});

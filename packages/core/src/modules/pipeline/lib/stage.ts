import type { DeclaredEffect, Outcome } from "../../envelope/catalog.ts";

/** Where a Run is: `prepare` until its first handler is called, `plan`, `run`, then `deliver` for checking and delivering what `run` returned. */
export type Stage = "prepare" | "plan" | "run" | "deliver";

/** The outcome of a Run that ends in this stage without its app code saying what changed: the stage threw, or the framework stopped waiting for it. A command that is not loaded yet has no declared effect. */
export function outcomeOf(stage: Stage, execution: DeclaredEffect | undefined): Outcome {
  if (stage === "prepare") return "not_started";
  if (stage === "plan" || execution?.effect === "read") return "not_applied";
  return stage === "run" ? "unknown" : "applied";
}

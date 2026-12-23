import type { LoadedCommand } from "../../definition/define.ts";
import { type DeclarableCode, mayHaveApplied } from "../../envelope/catalog.ts";
import type { Failed } from "../../envelope/fail.ts";

export type FailingStage = "plan" | "run";

/** Says how a returned failure breaks the declarations of the command and of the Dependencies factory (`factoryCodes`), or `null` when it keeps to them. */
export function misuseOf(
  command: LoadedCommand,
  factoryCodes: readonly DeclarableCode[],
  stage: FailingStage,
  failed: Failed,
): string | null {
  const { code, outcome, strategy } = failed;
  const { effect, idempotency } = command.execution;
  if (!command.errors.includes(code) && !factoryCodes.includes(code)) {
    return `fail('${code}') needs '${code}' in the command's errors or in defineCli's deps.errors`;
  }
  if (stage === "plan" && mayHaveApplied(outcome)) {
    return `fail('${code}') in a plan cannot report outcome '${outcome}': a plan changes nothing`;
  }
  if (effect === "read" && mayHaveApplied(outcome)) {
    return `fail('${code}') on a read command cannot report outcome '${outcome}'`;
  }
  if (strategy === "retry" && mayHaveApplied(outcome) && idempotency !== "natural") {
    return `fail('${code}') cannot advise retry after outcome '${outcome}' unless idempotency is natural`;
  }
  return null;
}

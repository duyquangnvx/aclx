import type { Host, OutputFailure } from "../host/host.ts";
import { errorCode } from "../workspace/workspace.ts";
import { type CatalogError, defaultMessageOf, deriveStrategy, type Standing } from "./catalog.ts";
import { catalogError } from "./envelope.ts";

type LostStdout = {
  readonly code: "STDOUT_CLOSED" | "ARTIFACT_WRITE_FAILED";
  readonly message: string;
};

export function lostStdout(failure: OutputFailure): LostStdout {
  if (failure.kind === "closed") {
    return { code: "STDOUT_CLOSED", message: defaultMessageOf("STDOUT_CLOSED") };
  }
  const code = errorCode(failure.cause);
  const reason = code === undefined ? "" : ` (${code})`;
  return { code: "ARTIFACT_WRITE_FAILED", message: `Could not write stdout${reason}` };
}

/** Waits until stdout has taken a success that was written to it, and returns the failure that takes its place when it was lost. */
export async function lostAnswer(host: Host, standing: Standing): Promise<CatalogError | null> {
  const failure = await host.stdout.written();
  if (failure === null) return null;
  const { code, message } = lostStdout(failure);
  const { outcome, execution, keyGiven } = standing;
  const strategy = deriveStrategy(code, outcome, execution, keyGiven);
  return catalogError({ code, message, outcome, strategy, details: null });
}

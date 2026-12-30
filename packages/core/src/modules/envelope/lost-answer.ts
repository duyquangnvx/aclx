import type { Host, OutputFailure } from "../host/host.ts";
import { couldNotWrite } from "../workspace/workspace.ts";
import { type CatalogError, catalogError, defaultMessageOf, type Standing } from "./catalog.ts";

type LostStdout = {
  readonly code: "STDOUT_CLOSED" | "ARTIFACT_WRITE_FAILED";
  readonly message: string;
};

export function lostStdout(failure: OutputFailure): LostStdout {
  if (failure.kind === "closed") {
    return { code: "STDOUT_CLOSED", message: defaultMessageOf("STDOUT_CLOSED") };
  }
  return { code: "ARTIFACT_WRITE_FAILED", message: couldNotWrite("stdout", failure.cause) };
}

/** Waits until stdout has taken a success that was written to it, and returns the failure that takes its place when it was lost. */
export async function lostAnswer(host: Host, standing: Standing): Promise<CatalogError | null> {
  const failure = await host.stdout.written();
  if (failure === null) return null;
  const { code, message } = lostStdout(failure);
  return catalogError(standing, { code, message, details: null });
}

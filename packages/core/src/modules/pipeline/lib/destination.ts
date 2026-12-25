import type { DeliveryMode } from "../../binding/binding.ts";
import type { Warning } from "../../envelope/envelope.ts";
import type { Host } from "../../host/host.ts";
import type { DeliveryOptions } from "../../schema/deliver.ts";
import { type Destination, openCallerFile, openWorkspace } from "../../workspace/workspace.ts";

const CLEANUP_FAILED: Warning = {
  code: "CLEANUP_FAILED",
  message: "Removing the Run's temporary files failed",
};

type Chosen = {
  readonly destination: Destination;
  readonly references: DeliveryOptions["references"];
  readonly named: (name: string) => string;
};

/** Where a Run's delivered Content goes: the caller's `--output` file, else the Run's Workspace. */
export function destinationOf(
  cliName: string,
  host: Host,
  runId: string,
  mode: DeliveryMode,
  over: AbortSignal,
): Chosen {
  if (mode.kind === "file") {
    return {
      destination: openCallerFile(mode.path, runId, over),
      references: "copy",
      named: () => `--output ${mode.path}`,
    };
  }
  return {
    destination: openWorkspace({ cliName, env: host.env, cwd: host.cwd, runId }, over),
    references: "keep",
    named: (name) => `the Artifact '${name}'`,
  };
}

/** Removes a Destination's temporary paths; anything left behind is a CLEANUP_FAILED warning, not a failed Run. */
export async function cleanUp(
  destination: Destination,
  report: (warning: Warning) => void,
): Promise<void> {
  if ((await destination.removeTemporary()) === "left") report(CLEANUP_FAILED);
}

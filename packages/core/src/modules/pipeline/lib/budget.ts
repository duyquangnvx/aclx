import { Buffer } from "node:buffer";
import { basename } from "node:path";

import {
  type CatalogError,
  type DeclaredEffect,
  deriveStrategy,
  type Outcome,
} from "../../envelope/catalog.ts";
import { catalogError, type Warning } from "../../envelope/envelope.ts";
import { fileIdentity } from "../../workspace/file-identity.ts";
import {
  errorCode,
  type FileRef,
  openWorkspace,
  type WorkspaceOptions,
} from "../../workspace/workspace.ts";
import { cleanUp } from "./destination.ts";

export const DEFAULT_OUTPUT_BUDGET: number = 16 * 1024;

export type Budget = {
  readonly limit: number;
  readonly outcome: Outcome;
  readonly execution: DeclaredEffect;
  readonly keyGiven: boolean;
};

type Kept = { readonly error: CatalogError; readonly artifacts: readonly FileRef[] };

const ENVELOPE_NAME = "envelope";
const ENVELOPE_EXTENSION = "json";
const JSON_MEDIA_TYPE = "application/json";
const FIRST_SUFFIX = 2;

function unusedName(artifacts: readonly FileRef[]): string {
  const taken = new Set(artifacts.map((artifact) => fileIdentity(basename(artifact.path))));
  let name = `${ENVELOPE_NAME}.${ENVELOPE_EXTENSION}`;
  for (let suffix = FIRST_SUFFIX; taken.has(fileIdentity(name)); suffix += 1) {
    name = `${ENVELOPE_NAME}-${suffix}.${ENVELOPE_EXTENSION}`;
  }
  return name;
}

export function sizeOf(line: string): number {
  return Buffer.byteLength(line);
}

/** Saves an Envelope line over the Output budget as an Artifact and returns the failure that points at it. */
export async function keepOversized(
  line: string,
  budget: Budget,
  workspace: WorkspaceOptions,
  artifacts: readonly FileRef[],
  report: (warning: Warning) => void,
): Promise<Kept> {
  const name = unusedName(artifacts);
  const destination = openWorkspace(workspace);
  const written = await destination.write(name, Buffer.from(line), JSON_MEDIA_TYPE);
  await cleanUp(destination, report);
  const { execution, keyGiven, limit, outcome } = budget;
  if (!written.ok) {
    const code = errorCode(written.cause);
    const error = catalogError({
      code: "ARTIFACT_WRITE_FAILED",
      message: `Could not write the Artifact '${name}'${code === undefined ? "" : ` (${code})`}`,
      outcome,
      strategy: deriveStrategy("ARTIFACT_WRITE_FAILED", outcome, execution, keyGiven),
      details: null,
    });
    return { error, artifacts };
  }
  const { ref } = written;
  const size = sizeOf(line);
  const error = catalogError({
    code: "OUTPUT_LIMIT_EXCEEDED",
    message: `The Envelope is ${size} bytes, over the Output budget of ${limit}; the whole Envelope is saved at ${ref.path}`,
    outcome,
    strategy: deriveStrategy("OUTPUT_LIMIT_EXCEEDED", outcome, execution, keyGiven),
    details: { size, limit, envelope: ref },
  });
  return { error, artifacts: [...artifacts, ref] };
}

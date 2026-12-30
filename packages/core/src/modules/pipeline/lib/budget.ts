import { Buffer } from "node:buffer";
import { basename } from "node:path";

import { type CatalogError, catalogError, type Standing } from "../../envelope/catalog.ts";
import type { Warning } from "../../envelope/envelope.ts";
import { fileIdentity } from "../../workspace/file-identity.ts";
import {
  couldNotWrite,
  type FileRef,
  openWorkspace,
  type WorkspaceOptions,
} from "../../workspace/workspace.ts";
import { cleanUp } from "./destination.ts";

export const DEFAULT_OUTPUT_BUDGET: number = 16 * 1024;

type Budget = Standing & { readonly limit: number };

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
  if (!written.ok) {
    const error = catalogError(budget, {
      code: "ARTIFACT_WRITE_FAILED",
      message: couldNotWrite(`the Artifact '${name}'`, written.cause),
      details: null,
    });
    return { error, artifacts };
  }
  const { ref } = written;
  const { limit } = budget;
  const size = sizeOf(line);
  const error = catalogError(budget, {
    code: "OUTPUT_LIMIT_EXCEEDED",
    message: `The Envelope is ${size} bytes, over the Output budget of ${limit}; the whole Envelope is saved at ${ref.path}`,
    details: { size, limit, envelope: ref },
  });
  return { error, artifacts: [...artifacts, ref] };
}

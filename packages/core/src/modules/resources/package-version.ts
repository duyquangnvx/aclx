import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { readPackageJson } from "./package-json.ts";

const PackageJson = z.object({ version: z.string() });

export type PackageVersion =
  | { readonly ok: true; readonly version: string }
  | { readonly ok: false; readonly problem: string };

/** Reads `version` from the `package.json` at the package root; a missing root, file or field is a problem, never a throw. */
export function readPackageVersion(packageRoot: string | null): PackageVersion {
  const read = readPackageJson(packageRoot, PackageJson, "a string version");
  return read.ok ? { ok: true, version: read.value.version } : read;
}

const PackageDescription = z.object({ description: z.string() });

function isMissingFile(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "ENOENT";
}

/** Reads `description` from the `package.json` at the package root; null when the root, file or field is missing. Throws on a file that is not JSON. */
export function readPackageDescription(packageRoot: string | null): string | null {
  if (packageRoot === null) return null;
  let text: string;
  try {
    text = readFileSync(join(packageRoot, "package.json"), "utf8");
  } catch (thrown) {
    if (isMissingFile(thrown)) return null;
    throw thrown;
  }
  const parsed = PackageDescription.safeParse(JSON.parse(text));
  return parsed.success ? parsed.data.description : null;
}

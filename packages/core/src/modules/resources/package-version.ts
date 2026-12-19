import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const PackageJson = z.object({ version: z.string() });

export type PackageVersion =
  | { readonly ok: true; readonly version: string }
  | { readonly ok: false; readonly problem: string };

/** Reads `version` from the `package.json` at the package root; a missing root, file or field is a problem, never a throw. */
export function readPackageVersion(packageRoot: string | null): PackageVersion {
  if (packageRoot === null) {
    return { ok: false, problem: "Expected a package.json above the entry file" };
  }
  const path = join(packageRoot, "package.json");
  const problem = `Expected a string version in ${path}`;
  try {
    const parsed = PackageJson.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? { ok: true, version: parsed.data.version } : { ok: false, problem };
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    return { ok: false, problem: `${problem}: ${message}` };
  }
}

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { z } from "zod";

type PackageJson<T> =
  | { readonly ok: true; readonly value: T; readonly path: string }
  | { readonly ok: false; readonly problem: string };

/** Reads what `schema` takes from the `package.json` at the package root. A missing root or file, or one without what `expected` names, is a problem, never a throw. */
export function readPackageJson<T>(
  packageRoot: string | null,
  schema: z.ZodType<T>,
  expected: string,
): PackageJson<T> {
  if (packageRoot === null) {
    return { ok: false, problem: "Expected a package.json above the entry file" };
  }
  const path = join(packageRoot, "package.json");
  const problem = `Expected ${expected} in ${path}`;
  try {
    const parsed = schema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? { ok: true, value: parsed.data, path } : { ok: false, problem };
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    return { ok: false, problem: `${problem}: ${message}` };
  }
}

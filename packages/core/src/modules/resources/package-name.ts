import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

export type PackageName =
  | { readonly kind: "public"; readonly name: string }
  | { readonly kind: "private" }
  | { readonly kind: "unnamed"; readonly problem: string };

const NAME = /^(?:@[a-z\d][\w.\-]*\/)?[a-z\d][\w.\-]*$/iv;

const PackageJson = z.union([
  z.object({ private: z.literal(true) }).transform(() => ({ kind: "private" as const })),
  z
    .object({ private: z.literal(false).optional(), name: z.string().regex(NAME) })
    .transform(({ name }) => ({ kind: "public" as const, name })),
]);

/**
 * Reads the name under which a registry may hold the package at the package root. The name is safe inside shell
 * quotes, and npm reads it as a package, never as an option, a path or a URL. A missing root, file or name, or one
 * outside the rules of https://docs.npmjs.com/cli/configuring-npm/package-json#name, is a problem, never a throw.
 */
export function readPackageName(packageRoot: string | null): PackageName {
  if (packageRoot === null) {
    return { kind: "unnamed", problem: "Expected a package.json above the entry file" };
  }
  const path = join(packageRoot, "package.json");
  const problem = `Expected the name of an npm package in ${path}`;
  try {
    const parsed = PackageJson.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? parsed.data : { kind: "unnamed", problem };
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    return { kind: "unnamed", problem: `${problem}: ${message}` };
  }
}

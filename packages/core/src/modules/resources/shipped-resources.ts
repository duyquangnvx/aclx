import { statSync } from "node:fs";
import { resolve } from "node:path";

import type { Cli, ShippedPath } from "../definition/define.ts";
import type { Warning } from "../envelope/envelope.ts";

type Kind = "directory" | "file";

type Resolved = { readonly path: string | null; readonly warning?: Warning };

export type ShippedResources = {
  readonly docs: string | null;
  readonly changelog: string | null;
  readonly warnings: readonly Warning[];
};

function hasKind(path: string, kind: Kind): boolean {
  const stats = statSync(path, { throwIfNoEntry: false });
  return kind === "directory" ? stats?.isDirectory() === true : stats?.isFile() === true;
}

function resolveShipped(
  packageRoot: string,
  declared: ShippedPath | undefined,
  conventional: string,
  kind: Kind,
): Resolved {
  if (declared === false) return { path: null };
  const path = resolve(packageRoot, declared ?? conventional);
  if (hasKind(path, kind)) return { path };
  if (declared === undefined) return { path: null };
  return {
    path: null,
    warning: { code: "MISSING_RESOURCE", message: `Expected a ${kind} at ${path}` },
  };
}

/** The directory of the CLI's Skill sources, or null when it ships none or has turned them off. */
export function skillsDirectory(cli: Cli, packageRoot: string | null): string | null {
  if (packageRoot === null) return null;
  return resolveShipped(packageRoot, cli.skills, "skills", "directory").path;
}

/** Resolves the CLI's docs and changelog against the package root; a declared resource that is missing adds a warning. */
export function resolveShippedResources(cli: Cli, packageRoot: string | null): ShippedResources {
  if (packageRoot === null) return { docs: null, changelog: null, warnings: [] };
  const docs = resolveShipped(packageRoot, cli.docs, "docs", "directory");
  const changelog = resolveShipped(packageRoot, cli.changelog, "CHANGELOG.md", "file");
  return {
    docs: docs.path,
    changelog: changelog.path,
    warnings: [docs.warning, changelog.warning].filter((warning) => warning !== undefined),
  };
}

/** A warning for each Shipped resource the CLI declares (docs, changelog, skills) that is missing under the package root. */
export function missingShippedResources(cli: Cli, packageRoot: string | null): readonly Warning[] {
  if (packageRoot === null) return [];
  return [
    resolveShipped(packageRoot, cli.docs, "docs", "directory").warning,
    resolveShipped(packageRoot, cli.changelog, "CHANGELOG.md", "file").warning,
    resolveShipped(packageRoot, cli.skills, "skills", "directory").warning,
  ].filter((warning) => warning !== undefined);
}

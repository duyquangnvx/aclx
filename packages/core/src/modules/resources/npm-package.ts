import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

/** A package that a registry may hold: its name, and the registry it is published to, null for the one that npm uses by default. */
export type PublicPackage = {
  readonly kind: "public";
  readonly name: string;
  readonly registry: string | null;
};

export type NpmPackage =
  | PublicPackage
  | { readonly kind: "private" }
  | { readonly kind: "unknown"; readonly problem: string };

const NAME = /^(?:@[a-z\d][\w.\-]*\/)?[a-z\d][\w.\-]*$/iv;

const PackageJson = z.union([
  z.object({ private: z.literal(true) }),
  z.object({
    private: z.literal(false).optional(),
    name: z.string().regex(NAME),
    publishConfig: z.unknown().optional(),
  }),
]);
const PublishConfig = z.record(z.string(), z.unknown()).default({});
const ONE_WORD_IN_EVERY_SHELL = /^https?:\/\/[\w.\-]+(?::\d+)?\/[\w.\-:\/%@]*$/v;
const Registry = z.url({ normalize: true }).regex(ONE_WORD_IN_EVERY_SHELL);

function registryKey(name: string): string {
  return name.startsWith("@") ? `${name.split("/")[0]}:registry` : "registry";
}

function identityIn(packageJson: unknown, path: string): NpmPackage {
  const found = PackageJson.safeParse(packageJson);
  if (!found.success) {
    return { kind: "unknown", problem: `Expected the name of an npm package in ${path}` };
  }
  if (found.data.private === true) return { kind: "private" };
  const { name, publishConfig } = found.data;
  const config = PublishConfig.safeParse(publishConfig);
  const declared = config.data?.[registryKey(name)] ?? config.data?.["registry"];
  if (config.success && declared === undefined) return { kind: "public", name, registry: null };
  const registry = Registry.safeParse(declared);
  if (registry.success) return { kind: "public", name, registry: registry.data };
  const problem = `Expected the registry in the publishConfig of ${path} to be an http or https address without a user, a query or a character that a shell reads`;
  return { kind: "unknown", problem };
}

/**
 * Reads under which name, and on which registry, npm may find the package at the package root. Both are one word in
 * every shell, with and without quotes, and npm reads the name as a package, never as an option, a path or a URL. A
 * missing root, file or name, a name outside https://docs.npmjs.com/cli/configuring-npm/package-json#name, or a
 * registry that is no such address, is a problem, never a throw.
 */
export function readNpmPackage(packageRoot: string | null): NpmPackage {
  if (packageRoot === null) {
    return { kind: "unknown", problem: "Expected a package.json above the entry file" };
  }
  const path = join(packageRoot, "package.json");
  try {
    return identityIn(JSON.parse(readFileSync(path, "utf8")), path);
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    return {
      kind: "unknown",
      problem: `Expected the name of an npm package in ${path}: ${message}`,
    };
  }
}

/** The options that send npm to the registry of the package: for its scope when it has one, so that npm finds what it depends on where it always does. */
export function registryFlags({ name, registry }: PublicPackage): readonly string[] {
  return registry === null ? [] : [`--${registryKey(name)}=${registry}`];
}

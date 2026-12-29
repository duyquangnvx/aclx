import { z } from "zod";

import type { Cli } from "../definition/define.ts";
import { installAddress, USABLE_ADDRESS, usableAddress } from "../definition/registry-address.ts";
import { readPackageJson } from "./package-json.ts";

/** A package that a registry may hold: its name, and the registry it is installed from, null for the one that npm uses by default. */
export type PublicPackage = {
  readonly kind: "public";
  readonly name: string;
  readonly registry: string | null;
};

export type NpmPackage =
  | PublicPackage
  | { readonly kind: "private" }
  | { readonly kind: "unnamed"; readonly problem: string }
  | { readonly kind: "unusable-registry"; readonly problem: string };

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
const DEFAULT_REGISTRY = "https://registry.npmjs.org/";

function registryKey(name: string): string {
  return name.startsWith("@") ? `${name.split("/")[0]}:registry` : "registry";
}

function publishAddress(name: string, publishConfig: unknown): string | null {
  const config = PublishConfig.safeParse(publishConfig);
  if (!config.success) return null;
  return usableAddress(
    config.data[registryKey(name)] ?? config.data["registry"] ?? DEFAULT_REGISTRY,
  );
}

/** Reads under which name, and on which registry, npm may find the package at the package root: the `installRegistry` of the CLI, else the one it publishes to. Anything missing or unusable is a problem, never a throw. Both are one word in every shell, with and without quotes, and npm takes the name for a package, never for an option, a path or a URL. */
export function readNpmPackage(cli: Cli, packageRoot: string | null): NpmPackage {
  const read = readPackageJson(packageRoot, PackageJson, "the name of an npm package");
  if (!read.ok) return { kind: "unnamed", problem: read.problem };
  if (read.value.private === true) return { kind: "private" };
  const { name, publishConfig } = read.value;
  const registry =
    cli.installRegistry === undefined
      ? publishAddress(name, publishConfig)
      : installAddress(cli.installRegistry);
  if (registry === null) {
    const problem = `Expected the registry in the publishConfig of ${read.path} to be ${USABLE_ADDRESS}`;
    return { kind: "unusable-registry", problem };
  }
  return { kind: "public", name, registry: registry === DEFAULT_REGISTRY ? null : registry };
}

/** The options that send npm to the registry of the package: for its scope when it has one, so that npm finds what it depends on where it always does. */
export function registryFlags({ name, registry }: PublicPackage): readonly string[] {
  return registry === null ? [] : [`--${registryKey(name)}=${registry}`];
}

/** The words of the command that installs the package globally: its latest version where npm puts it, or `copy`. */
export function globalInstall(
  npmPackage: PublicPackage,
  copy?: { readonly version: string; readonly prefix: string },
): readonly string[] {
  const { name } = npmPackage;
  const flags = registryFlags(npmPackage);
  if (copy === undefined) return ["npm", "install", "-g", ...flags, name];
  const { version, prefix } = copy;
  return ["npm", "install", "-g", "--prefix", prefix, ...flags, `${name}@${version}`];
}

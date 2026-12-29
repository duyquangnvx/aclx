import { z } from "zod";

import { readPackageJson } from "./package-json.ts";

/** A package that a registry may hold: its name, and the registry it is published to, null for the one that npm uses by default. */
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
const WebAddress = z.url({ protocol: /^https?$/v, normalize: true });
const DEFAULT_REGISTRY = "https://registry.npmjs.org/";
const SAFE_WITHOUT_QUOTES = /^[\w.~\-:\/%@]+$/v;

function usableAddress(declared: unknown): string | null {
  const parsed = WebAddress.safeParse(declared);
  if (!parsed.success) return null;
  const { href, username, password } = new URL(parsed.data);
  const isPlain = username === "" && password === "" && SAFE_WITHOUT_QUOTES.test(href);
  return isPlain ? href : null;
}

function registryKey(name: string): string {
  return name.startsWith("@") ? `${name.split("/")[0]}:registry` : "registry";
}

/** Reads under which name, and on which registry, npm may find the package at the package root; anything missing or unusable is a problem, never a throw. Both are one word in every shell, with and without quotes, and npm takes the name for a package, never for an option, a path or a URL. */
export function readNpmPackage(packageRoot: string | null): NpmPackage {
  const read = readPackageJson(packageRoot, PackageJson, "the name of an npm package");
  if (!read.ok) return { kind: "unnamed", problem: read.problem };
  if (read.value.private === true) return { kind: "private" };
  const { name, publishConfig } = read.value;
  const config = PublishConfig.safeParse(publishConfig);
  const declared = config.data?.[registryKey(name)] ?? config.data?.["registry"];
  if (config.success && declared === undefined) return { kind: "public", name, registry: null };
  const registry = usableAddress(declared);
  if (registry === null) {
    const problem = `Expected the registry in the publishConfig of ${read.path} to be an http or https address without a user, a query or a character that a shell reads`;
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

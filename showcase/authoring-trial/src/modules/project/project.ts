import { createHash } from "node:crypto";
import { cp, glob, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

import { z } from "zod";

import { host } from "../host/host.ts";
import { runToFiles } from "../processes/processes.ts";

const KIT = join(import.meta.dirname, "..", "..", "..");
export const REPO: string = join(KIT, "..", "..");
const CORE = join(REPO, "packages", "core");
const HTTP_DOCS = join(KIT, "..", "podcast-service", "docs", "http");
const TEMPLATE = join(KIT, "project");
const PROGRAM_NAME = "podyard";
const GIVEN = ["package.json", "tsconfig.json"] as const;
const SHORT_TEMPORARY_ROOT = "/tmp";
const PLACEHOLDER = /\{\{(?<name>\w+)\}\}/gu;

const manifestSchema = z.looseObject({
  name: z.string(),
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

const fromKit = createRequire(import.meta.url);
const fromRepo = createRequire(join(REPO, "package.json"));

/** The packed framework, as a user of the package would download it. */
export interface PackedCore {
  readonly tarball: string;
  readonly version: string;
  readonly digest: string;
}

/** A project in a directory of its own, whose path says nothing about this kit. */
export interface Project {
  readonly root: string;
  readonly directory: string;
}

async function manifestAt(path: string): Promise<z.infer<typeof manifestSchema>> {
  return manifestSchema.parse(JSON.parse(await readFile(path, "utf8")));
}

async function step(
  name: string,
  logs: string,
  call: { readonly command: string; readonly args: readonly string[]; readonly cwd: string },
): Promise<void> {
  const log = join(logs, `${name}.log`);
  const { exitCode } = await runToFiles(
    { ...call, env: host.inherited },
    log,
    join(logs, `${name}.err.log`),
  );
  if (exitCode !== 0) {
    throw new Error(`Expected ${name} to exit with 0, got ${String(exitCode)}; see ${log}`);
  }
}

/** Builds `@aclx/core` and packs it into `out`. */
export async function packCore(out: string): Promise<PackedCore> {
  await step("build-core", out, {
    command: "pnpm",
    args: ["--filter", "@aclx/core", "build"],
    cwd: REPO,
  });
  await step("pack-core", out, {
    command: "pnpm",
    args: ["--filter", "@aclx/core", "pack", "--pack-destination", out],
    cwd: REPO,
  });
  const { version } = await manifestAt(join(CORE, "package.json"));
  const tarball = join(out, `aclx-core-${version}.tgz`);
  const digest = createHash("sha256")
    .update(await readFile(tarball))
    .digest("hex");
  return { tarball, version, digest };
}

async function filesIn(directory: string): Promise<ReadonlyMap<string, string>> {
  const files = new Map<string, string>();
  for await (const entry of glob("**/*.{js,ts}", { cwd: directory })) {
    files.set(entry, await readFile(join(directory, entry), "utf8"));
  }
  return files;
}

async function requireInstalledFromTarball(project: string): Promise<void> {
  const [built, installed] = await Promise.all([
    filesIn(join(CORE, "dist")),
    filesIn(join(project, "node_modules", "@aclx", "core", "dist")),
  ]);
  const same =
    built.size === installed.size &&
    [...built].every(([path, content]) => installed.get(path) === content);
  if (!same) throw new Error(`Expected ${project} to hold the packed @aclx/core, not another one`);
}

async function writeBrief(
  directory: string,
  values: Readonly<Record<string, string>>,
): Promise<void> {
  const template = await readFile(join(TEMPLATE, "BRIEF.md"), "utf8");
  const brief = template.replaceAll(PLACEHOLDER, (placeholder, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Expected a value for ${placeholder} in the brief`);
    return value;
  });
  await writeFile(join(directory, "BRIEF.md"), brief);
}

/**
 * Makes a project with the brief, the HTTP description and installed dependencies. npm copies every
 * package, so no link leads back to this repo or to a package store. The path is short because the
 * sandbox replaces a long temporary directory with one that other sessions share.
 */
export async function createProject(
  core: PackedCore,
  briefValues: Readonly<Record<string, string>>,
  logs: string,
): Promise<Project> {
  const root = await realpath(await mkdtemp(join(SHORT_TEMPORARY_ROOT, "work-")));
  const directory = join(root, PROGRAM_NAME);
  await mkdir(directory);
  await cp(HTTP_DOCS, join(directory, "http-api"), { recursive: true });
  await cp(join(TEMPLATE, "tsconfig.json"), join(directory, "tsconfig.json"));
  await writeBrief(directory, briefValues);

  const [zod, typescript, nodeTypes] = await Promise.all([
    manifestAt(fromKit.resolve("zod/package.json")),
    manifestAt(fromRepo.resolve("typescript/package.json")),
    manifestAt(fromRepo.resolve("@types/node/package.json")),
  ]);
  const template = await manifestAt(join(TEMPLATE, "package.json"));
  const manifest = {
    ...template,
    dependencies: { "@aclx/core": core.version, zod: zod.version },
    devDependencies: { "@types/node": nodeTypes.version, typescript: typescript.version },
  };
  await writeFile(join(directory, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await step("install", logs, {
    command: "npm",
    args: [
      "install",
      "--no-save",
      "--no-package-lock",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      core.tarball,
    ],
    cwd: directory,
  });
  await rm(join(directory, "node_modules", ".package-lock.json"), { force: true });
  await requireInstalledFromTarball(directory);
  return { root, directory };
}

/** Which of the files the brief gave were changed, then puts them back. */
export async function restoreGivenFiles(
  original: string,
  directory: string,
): Promise<readonly string[]> {
  const changed: string[] = [];
  for (const name of GIVEN) {
    const given = await readFile(join(original, name), "utf8");
    const found = await readFile(join(directory, name), "utf8").catch(() => null);
    if (found !== given) changed.push(name);
    await writeFile(join(directory, name), given);
  }
  return changed;
}

export async function copyGivenFiles(directory: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const name of [...GIVEN, "BRIEF.md"]) await cp(join(directory, name), join(to, name));
}

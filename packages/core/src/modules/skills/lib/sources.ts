import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Cli } from "../../definition/define.ts";
import { readPackageName } from "../../resources/package-name.ts";
import { readFiles, type SkillFiles, statOrNull } from "./files.ts";
import { renderSkillFile, type RenderTarget, SKILL_FILE } from "./render.ts";

export function renderTarget(cli: Cli, packageRoot: string | null): RenderTarget {
  const found = readPackageName(packageRoot);
  return { bin: cli.name, packageName: found.kind === "public" ? found.name : null };
}

/** A Skill source rendered for one CLI: the files an Installed skill of it holds. */
export type RenderedSkill = { readonly name: string; readonly files: SkillFiles };

export async function renderSource(
  root: string,
  name: string,
  target: RenderTarget,
): Promise<RenderedSkill> {
  const dir = join(root, name);
  const where = join(dir, SKILL_FILE);
  const skillFile = await statOrNull(where);
  if (skillFile?.isFile() !== true) throw new Error(`Expected a Skill source file at ${where}`);
  const files = new Map(await readFiles(dir));
  const text = await readFile(where, "utf8");
  files.set(SKILL_FILE, new TextEncoder().encode(await renderSkillFile(text, name, target, where)));
  return { name, files };
}

export async function directoryNames(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
}

/** Reads and renders every Skill source; throws on the first invalid one, before anything is written. */
export async function renderSources(
  root: string | null,
  target: RenderTarget,
): Promise<readonly RenderedSkill[]> {
  if (root === null) return [];
  const rendered: RenderedSkill[] = [];
  for (const name of await directoryNames(root))
    rendered.push(await renderSource(root, name, target));
  return rendered;
}

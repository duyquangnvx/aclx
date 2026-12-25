import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { readFiles, type SkillFiles, statOrNull } from "./files.ts";
import { renderSkillFile, SKILL_FILE } from "./render.ts";

/** A Skill source rendered for one binary: the files an Installed skill of it holds. */
export type RenderedSkill = { readonly name: string; readonly files: SkillFiles };

/** Reads and renders one Skill source; throws when it is invalid. */
export async function renderSource(
  root: string,
  name: string,
  bin: string,
): Promise<RenderedSkill> {
  const dir = join(root, name);
  const where = join(dir, SKILL_FILE);
  const skillFile = await statOrNull(where);
  if (skillFile?.isFile() !== true) throw new Error(`Expected a Skill source file at ${where}`);
  const files = new Map(await readFiles(dir));
  const text = await readFile(where, "utf8");
  files.set(SKILL_FILE, new TextEncoder().encode(await renderSkillFile(text, name, bin, where)));
  return { name, files };
}

/** The name of every Skill source, a directory of `root`, in sorted order. */
export async function sourceNames(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
}

/** Reads and renders every Skill source; throws on the first invalid one, before anything is written. */
export async function renderSources(
  root: string | null,
  bin: string,
): Promise<readonly RenderedSkill[]> {
  if (root === null) return [];
  const rendered: RenderedSkill[] = [];
  for (const name of await sourceNames(root)) rendered.push(await renderSource(root, name, bin));
  return rendered;
}

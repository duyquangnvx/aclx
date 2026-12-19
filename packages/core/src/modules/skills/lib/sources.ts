import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { readFiles, type SkillFiles, statOrNull } from "./files.ts";
import { renderSkillFile, SKILL_FILE } from "./render.ts";

/** A Skill source rendered for one binary: the files an Installed skill of it holds. */
export type RenderedSkill = { readonly name: string; readonly files: SkillFiles };

async function renderSource(root: string, name: string, bin: string): Promise<RenderedSkill> {
  const dir = join(root, name);
  const where = join(dir, SKILL_FILE);
  const skillFile = await statOrNull(where);
  if (skillFile?.isFile() !== true) throw new Error(`Expected a Skill source file at ${where}`);
  const files = new Map(await readFiles(dir));
  const text = await readFile(where, "utf8");
  files.set(SKILL_FILE, new TextEncoder().encode(await renderSkillFile(text, name, bin, where)));
  return { name, files };
}

/** Reads and renders every Skill source, a directory of `root`; throws on the first invalid one, before anything is written. */
export async function renderSources(
  root: string | null,
  bin: string,
): Promise<readonly RenderedSkill[]> {
  if (root === null) return [];
  const entries = await readdir(root, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
  const rendered: RenderedSkill[] = [];
  for (const name of names) rendered.push(await renderSource(root, name, bin));
  return rendered;
}

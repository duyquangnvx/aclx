import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { hashes, readFiles, statOrNull } from "./files.ts";
import type { RenderedSkill } from "./sources.ts";

export const SIDECAR = ".aclx.json";

export type Sidecar = {
  readonly cli: string;
  readonly version: string | null;
  readonly files: Readonly<Record<string, string>>;
};

const Sidecar: z.ZodType<Sidecar> = z.object({
  cli: z.string(),
  version: z.string().nullable(),
  files: z.record(z.string(), z.string()),
});

export const STATES = ["missing", "current", "outdated", "modified", "foreign"] as const;

export type State = (typeof STATES)[number];

function sameFiles(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => b[key] === a[key]);
}

async function readSidecar(dir: string): Promise<Sidecar | null> {
  const file = await statOrNull(join(dir, SIDECAR));
  if (file?.isFile() !== true) return null;
  try {
    const parsed = Sidecar.safeParse(JSON.parse(await readFile(join(dir, SIDECAR), "utf8")));
    return parsed.success ? parsed.data : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** The state of the Installed skill at `dir` against the rendered Skill source, for the CLI named `bin`. */
export async function stateOf(dir: string, skill: RenderedSkill, bin: string): Promise<State> {
  const entry = await statOrNull(dir);
  if (entry === null) return "missing";
  if (!entry.isDirectory()) return "foreign";
  const sidecar = await readSidecar(dir);
  if (sidecar?.cli !== bin) return "foreign";
  if (!sameFiles(hashes(await readFiles(dir, new Set([SIDECAR]))), sidecar.files))
    return "modified";
  if (!sameFiles(hashes(skill.files), sidecar.files)) return "outdated";
  return "current";
}

export function sidecarOf(skill: RenderedSkill, bin: string, version: string | null): Sidecar {
  return { cli: bin, version, files: hashes(skill.files) };
}

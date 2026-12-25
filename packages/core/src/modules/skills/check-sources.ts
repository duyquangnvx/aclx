import type { Cli } from "../definition/define.ts";
import { skillsDirectory } from "../resources/shipped-resources.ts";
import { renderSource, sourceNames } from "./lib/sources.ts";

/** What is wrong with the skills a CLI ships: a Skill source that cannot be rendered, or a skills directory without any. */
export type SkillFault =
  | { readonly kind: "invalid"; readonly thrown: unknown }
  | { readonly kind: "none"; readonly root: string };

/** Renders every Skill source as `self skills install` does, and goes on after an invalid one. */
export async function skillFaults(
  cli: Cli,
  packageRoot: string | null,
): Promise<readonly SkillFault[]> {
  const root = skillsDirectory(cli, packageRoot);
  if (root === null) return [];
  const names = await sourceNames(root);
  if (names.length === 0) return [{ kind: "none", root }];
  const faults: SkillFault[] = [];
  for (const name of names) {
    try {
      await renderSource(root, name, cli.name);
    } catch (thrown) {
      faults.push({ kind: "invalid", thrown });
    }
  }
  return faults;
}

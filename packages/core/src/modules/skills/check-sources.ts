import type { Cli } from "../definition/define.ts";
import { skillsDirectory } from "../resources/shipped-resources.ts";
import { directoryNames, renderSource, renderTarget } from "./lib/sources.ts";

export type SkillFault =
  | { readonly kind: "invalid"; readonly thrown: unknown }
  | { readonly kind: "none"; readonly root: string };

export async function skillFaults(
  cli: Cli,
  packageRoot: string | null,
): Promise<readonly SkillFault[]> {
  const root = skillsDirectory(cli, packageRoot);
  if (root === null) return [];
  const names = await directoryNames(root);
  if (names.length === 0) return [{ kind: "none", root }];
  const target = renderTarget(cli, packageRoot);
  const faults: SkillFault[] = [];
  for (const name of names) {
    try {
      await renderSource(root, name, target);
    } catch (thrown) {
      faults.push({ kind: "invalid", thrown });
    }
  }
  return faults;
}

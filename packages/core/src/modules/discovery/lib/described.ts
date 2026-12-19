import { type Branch, joined } from "../../command-tree/resolve.ts";
import { isGroup } from "../../command-tree/tree.ts";
import { type LoadedCommand, loadedCommand } from "../../definition/define.ts";

type Effect = LoadedCommand["execution"]["effect"];

/** A direct child of the root or a group, as `--help` and `--schema` list it. */
export type Entry =
  | {
      readonly kind: "command";
      readonly name: string;
      readonly path: string;
      readonly description: string;
      readonly effect: Effect;
    }
  | {
      readonly kind: "group";
      readonly name: string;
      readonly path: string;
      readonly description: string;
    };

/** Lists a group's children in declaration order, loading each leaf child (never a grandchild) for its description and Effect. */
export async function entriesOf(branch: Branch): Promise<readonly Entry[]> {
  const entries: Entry[] = [];
  for (const [name, node] of Object.entries(branch.commands)) {
    const path = joined(branch.path, name);
    if (isGroup(node)) {
      entries.push({ kind: "group", name, path, description: node.description });
      continue;
    }
    const command = loadedCommand(path, (await node()).default);
    entries.push({
      kind: "command",
      name,
      path,
      description: command.description,
      effect: command.execution.effect,
    });
  }
  return entries;
}

export type Confirm = "always" | "never" | "conditional";

export function confirmOf(execution: LoadedCommand["execution"]): Confirm {
  if (execution.effect === "read") return "never";
  const { confirm = execution.effect === "destructive" } = execution;
  if (typeof confirm === "function") return "conditional";
  return confirm ? "always" : "never";
}

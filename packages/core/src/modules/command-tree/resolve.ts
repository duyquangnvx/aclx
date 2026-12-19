import type { CommandLoader } from "../definition/define.ts";
import { didYouMean } from "./lib/did-you-mean.ts";
import { type Commands, isGroup } from "./tree.ts";

type Unknown = {
  readonly kind: "unknown";
  readonly message: string;
  readonly candidates: readonly string[];
};

type Leaf = {
  readonly kind: "leaf";
  readonly path: string;
  readonly load: CommandLoader;
  readonly rest: readonly string[];
};

export type Branch = {
  readonly kind: "group";
  readonly path: string;
  readonly description: string | null;
  readonly commands: Commands;
};

export type Resolution = Leaf | Unknown;

export type Location = Leaf | Branch | Unknown;

const FLAG_PREFIX = "-";

/** The Command path of a child named `name` under the group at `path` (the root is ""). */
export function joined(path: string, name: string): string {
  return path === "" ? name : `${path} ${name}`;
}

function childPaths(branch: Branch): readonly string[] {
  return Object.keys(branch.commands)
    .toSorted()
    .map((name) => joined(branch.path, name));
}

/** Walks the leading words of argv down the tree without loading any command: to a leaf, to the group where the words stop (the root for none), or to an unknown word. */
export function locateCommand(commands: Commands, argv: readonly string[]): Location {
  let branch: Branch = { kind: "group", path: "", description: null, commands };
  for (const [index, word] of argv.entries()) {
    if (word.startsWith(FLAG_PREFIX)) break;
    const node = Object.hasOwn(branch.commands, word) ? branch.commands[word] : undefined;
    const path = joined(branch.path, word);
    if (node === undefined) {
      const names = Object.keys(branch.commands);
      return {
        kind: "unknown",
        message: `Unknown command '${path}'`,
        candidates: didYouMean(word, names).map((name) => joined(branch.path, name)),
      };
    }
    if (!isGroup(node)) return { kind: "leaf", path, load: node, rest: argv.slice(index + 1) };
    branch = { kind: "group", path, description: node.description, commands: node.commands };
  }
  return branch;
}

/** Finds the leaf an argv names without loading any command module. */
export function resolveCommand(commands: Commands, argv: readonly string[]): Resolution {
  const located = locateCommand(commands, argv);
  if (located.kind !== "group") return located;
  return {
    kind: "unknown",
    message:
      located.path === "" ? "Expected a command" : `Expected a command after '${located.path}'`,
    candidates: childPaths(located),
  };
}

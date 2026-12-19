import type { CommandLoader, Commands } from "../definition/define.ts";
import { didYouMean } from "./did-you-mean.ts";

export type Resolution =
  | {
      readonly kind: "leaf";
      readonly path: string;
      readonly load: CommandLoader;
      readonly rest: readonly string[];
    }
  | { readonly kind: "unknown"; readonly message: string; readonly candidates: readonly string[] };

function wordsOf(path: string): readonly string[] {
  return path.split(" ");
}

function startsWith(argv: readonly string[], words: readonly string[]): boolean {
  return words.every((word, index) => argv[index] === word);
}

function candidatesFor(typed: readonly string[], names: readonly string[]): readonly string[] {
  const extending = names.filter(
    (name) => wordsOf(name).length > typed.length && startsWith(wordsOf(name), typed),
  );
  return extending.length > 0 ? extending.toSorted() : didYouMean(typed.join(" "), names);
}

/** Finds the leaf an argv names without loading any command module; a Command path of several words matches them in order. */
export function resolveCommand(commands: Commands, argv: readonly string[]): Resolution {
  const names = Object.keys(commands);
  if (argv.length === 0) {
    return { kind: "unknown", message: "Expected a command", candidates: names.toSorted() };
  }
  const path = names
    .filter((name) => startsWith(argv, wordsOf(name)))
    .toSorted((a, b) => wordsOf(b).length - wordsOf(a).length)
    .at(0);
  const load = path === undefined ? undefined : commands[path];
  if (path === undefined || load === undefined) {
    const depth = Math.max(...names.map((name) => wordsOf(name).length), 1);
    const typed = argv.slice(0, depth);
    return {
      kind: "unknown",
      message: `Unknown command '${typed.join(" ")}'`,
      candidates: candidatesFor(typed, names),
    };
  }
  return { kind: "leaf", path, load, rest: argv.slice(wordsOf(path).length) };
}

import type { CommandLoader, Commands } from "../definition/define.ts";
import { didYouMean } from "./lib/did-you-mean.ts";

export type Resolution =
  | {
      readonly kind: "leaf";
      readonly path: string;
      readonly load: CommandLoader;
      readonly rest: readonly string[];
    }
  | { readonly kind: "unknown"; readonly message: string; readonly candidates: readonly string[] };

/** Finds the leaf an argv names without loading any command module. */
export function resolveCommand(commands: Commands, argv: readonly string[]): Resolution {
  const names = Object.keys(commands);
  const [typed, ...rest] = argv;
  if (typed === undefined) {
    return { kind: "unknown", message: "Expected a command", candidates: names.toSorted() };
  }
  const load = Object.hasOwn(commands, typed) ? commands[typed] : undefined;
  if (load === undefined) {
    return {
      kind: "unknown",
      message: `Unknown command '${typed}'`,
      candidates: didYouMean(typed, names),
    };
  }
  return { kind: "leaf", path: typed, load, rest };
}

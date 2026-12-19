import type { Register } from "../../index.ts";
import type { Group, PathJoin } from "../command-tree/tree.ts";
import type { Cli, CommandLoader } from "./define.ts";

/** The registered CLI, or several CLIs as a union; `never` when the app registered none. */
export type RegisteredCli = Register extends { readonly cli: infer C } ? C : never;

type TreeModules<K, Prefix extends string> = {
  [P in keyof K & string]: K[P] extends Group<infer G>
    ? TreeModules<G, PathJoin<Prefix, P>>
    : K[P] extends CommandLoader
      ? readonly [PathJoin<Prefix, P>, Awaited<ReturnType<K[P]>>]
      : never;
}[keyof K & string];

type LeafModules<C> = C extends Cli<string, infer K> ? TreeModules<K, ""> : never;

/** The module at a Command path of the registered CLI, `never` for a path it lacks. */
export type ModuleAt<P> = Extract<LeafModules<RegisteredCli>, readonly [P, unknown]>[1];

/** The registered CLI's leaf Command paths, or `missing` when the app registered no CLI. */
export type RegisteredPath<Missing extends string> = [RegisteredCli] extends [never]
  ? Missing
  : LeafModules<RegisteredCli>[0];

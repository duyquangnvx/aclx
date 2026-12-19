import type { Register } from "../../index.ts";
import type { Cli } from "./define.ts";

/** The registered CLI, or several CLIs as a union; `never` when the app registered none. */
export type RegisteredCli = Register extends { readonly cli: infer C } ? C : never;

type LeafModules<C> =
  C extends Cli<string, infer K>
    ? { [P in keyof K & string]: readonly [P, Awaited<ReturnType<K[P]>>] }[keyof K & string]
    : never;

/** The module at a Command path of the registered CLI, `never` for a path it lacks. */
export type ModuleAt<P> = Extract<LeafModules<RegisteredCli>, readonly [P, unknown]>[1];

/** The registered CLI's leaf Command paths, or `missing` when the app registered no CLI. */
export type RegisteredPath<Missing extends string> = [RegisteredCli] extends [never]
  ? Missing
  : LeafModules<RegisteredCli>[0];

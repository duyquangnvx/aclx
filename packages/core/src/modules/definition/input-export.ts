import type { Commands, Group, PathJoin } from "../command-tree/tree.ts";

type ModuleOf<L> = L extends () => Promise<infer M> ? M : never;

type SameType<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type DefinedInput<D> = D extends { readonly input?: infer I } ? Exclude<I, undefined> : never;

type MissingInput<C, Prefix extends string = ""> = {
  [K in keyof C & string]: C[K] extends Group<infer G>
    ? MissingInput<G, PathJoin<Prefix, K>>
    : ModuleOf<C[K]> extends { readonly input: unknown }
      ? never
      : PathJoin<Prefix, K>;
}[keyof C & string];

type PairsItsInput<M> = [M] extends [never]
  ? true
  : M extends { readonly input: infer I; readonly default: infer D }
    ? SameType<Exclude<I, undefined>, DefinedInput<D>>
    : true;

type DifferentInput<C, Prefix extends string = ""> = {
  [K in keyof C & string]: C[K] extends Group<infer G>
    ? DifferentInput<G, PathJoin<Prefix, K>>
    : PairsItsInput<ModuleOf<C[K]>> extends true
      ? never
      : PathJoin<Prefix, K>;
}[keyof C & string];

/**
 * Requires every command module to export `input` (ADR 0013, 0017), naming every Command path that does not. It
 * reads only the `input` export: reading `default` here would make a handler that returns `next()` circular.
 */
export type InputExportChecks<C extends Commands> = [MissingInput<C>] extends [never]
  ? unknown
  : {
      readonly [
        K in MissingInput<C> as `Command '${K}' must export const input and pass that same object to defineCommand`
      ]: K;
    };

/**
 * Requires every command module's `input` export to have the type of the input it passes to `defineCommand`,
 * naming every Command path where it differs. It reads `default`, so it sits on test-harness parameters only.
 */
export type InputPairChecks<C extends Commands> = [DifferentInput<C>] extends [never]
  ? unknown
  : {
      readonly [
        K in DifferentInput<C> as `Command '${K}' must export as input the object it passes to defineCommand, but their types differ`
      ]: K;
    };

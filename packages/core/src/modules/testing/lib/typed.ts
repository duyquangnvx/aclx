import type { z } from "zod";

import type { Register } from "../../../index.ts";
import type { Shape } from "../../binding/binding.ts";
import type { Commands, Group } from "../../command-tree/tree.ts";
import type { Cli, CommandLoader, LoadedCommand } from "../../definition/define.ts";
import type { Deps, DepsFactory, HostView } from "../../definition/deps.ts";
import type { ErrorCode, FrameworkOnlyCode } from "../../envelope/catalog.ts";
import type { CollectionMeta, RunEnvelope, RunMeta } from "../../envelope/envelope.ts";
import type { Collection } from "../../schema/collection.ts";
import type { Delivered } from "../../schema/resource.ts";

type RegisterMissing =
  "Typed runs need the CLI registered: declare module '@aclx/core' { interface Register { cli: typeof cli } }";

type RegisteredCli = Register extends { readonly cli: infer C } ? C : never;

type Joined<Prefix extends string, Name extends string> = Prefix extends ""
  ? Name
  : `${Prefix} ${Name}`;

type TreeLeaves<K, Prefix extends string> = {
  [P in keyof K & string]: K[P] extends Group<infer G>
    ? TreeLeaves<G, Joined<Prefix, P>>
    : K[P] extends CommandLoader
      ? readonly [Joined<Prefix, P>, Awaited<ReturnType<K[P]>>["default"]]
      : never;
}[keyof K & string];

type Leaves<C> = C extends Cli<string, infer K> ? TreeLeaves<K, ""> : never;

export type CommandPath = [RegisteredCli] extends [never]
  ? RegisterMissing
  : Leaves<RegisteredCli>[0];

type CommandAt<P> = Extract<Leaves<RegisteredCli>, readonly [P, LoadedCommand]>[1];

type WireInput<D> = D extends { readonly input?: infer I }
  ? Exclude<I, undefined> extends infer S extends Shape
    ? z.input<z.ZodObject<S>>
    : never
  : never;

export type InputArgs<P, O> = [CommandAt<P>] extends [never]
  ? readonly unknown[]
  : // oxlint-disable-next-line typescript/no-generated-empty-object-type -- The empty object is assignable exactly when no input field is required.
    Record<never, never> extends WireInput<CommandAt<P>>
    ? readonly [input?: WireInput<CommandAt<P>>, options?: O]
    : readonly [input: WireInput<CommandAt<P>>, options?: O];

type DepsCode = RegisteredCli extends Cli<string, Commands, infer E> ? E : never;

/** A factory `testCli` builds the Dependencies with instead of the CLI's own; any factory while no `Register['deps']` exists. */
export type ReplacementFactory = [Deps] extends [never]
  ? (view: HostView) => unknown
  : DepsFactory<DepsCode>;

type ReachableCode<D> =
  | (D extends { readonly errors: readonly (infer E extends ErrorCode)[] } ? E : never)
  // oxlint-disable-next-line typescript/no-redundant-type-constituents -- DepsCode is never for a CLI without a deps factory.
  | DepsCode
  | Exclude<FrameworkOnlyCode, "UNKNOWN_COMMAND">;

type DataOf<D> = D extends { readonly output: infer O } ? Delivered<O> : never;

type MetaOf<D> = D extends { readonly output: Collection<z.ZodObject, boolean> }
  ? RunMeta & CollectionMeta
  : RunMeta;

export type CommandEnvelope<P> = RunEnvelope<
  DataOf<CommandAt<P>>,
  ReachableCode<CommandAt<P>>,
  MetaOf<CommandAt<P>>
>;

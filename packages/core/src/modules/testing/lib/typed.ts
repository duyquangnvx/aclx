import type { z } from "zod";

import type { Shape } from "../../binding/binding.ts";
import type { Cli, Commands, LoadedCommand } from "../../definition/define.ts";
import type { Deps, DepsFactory, HostView } from "../../definition/deps.ts";
import type { ModuleAt, RegisteredCli, RegisteredPath } from "../../definition/register.ts";
import type { ErrorCode, FrameworkOnlyCode } from "../../envelope/catalog.ts";
import type { CollectionMeta, RunEnvelope, RunMeta } from "../../envelope/envelope.ts";
import type { Collection } from "../../schema/collection.ts";
import type { Delivered } from "../../schema/resource.ts";

type RegisterMissing =
  "Typed runs need the CLI registered: declare module '@aclx/core' { interface Register { cli: typeof cli } }";

export type CommandPath = RegisteredPath<RegisterMissing>;

type CommandAt<P> =
  ModuleAt<P> extends { readonly default: infer D extends LoadedCommand } ? D : never;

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

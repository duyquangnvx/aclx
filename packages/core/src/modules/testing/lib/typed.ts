import type { z } from "zod";

import type { Shape } from "../../binding/binding.ts";
import type { Commands } from "../../command-tree/tree.ts";
import type { WaitingMethod } from "../../definition/auth.ts";
import type { Cli, LoadedCommand } from "../../definition/define.ts";
import type { Deps, DepsFactory, ViewOf } from "../../definition/deps.ts";
import type {
  CONFIGURATION_CODES,
  RENEWAL_CODES,
  SIGN_IN_CODES,
} from "../../definition/preparation-codes.ts";
import type { ModuleAt, RegisteredCli, RegisteredPath } from "../../definition/register.ts";
import type { DeclarableCode, ErrorCode, UndeclarableCode } from "../../envelope/catalog.ts";
import type {
  CollectionMeta,
  DryRunEnvelope,
  RunEnvelope,
  RunMeta,
} from "../../envelope/envelope.ts";
import type { Collection } from "../../schema/collection.ts";
import type { Delivered, OutputFlags } from "../../schema/resource.ts";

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
  ? readonly [input?: unknown, options?: O]
  : // oxlint-disable-next-line typescript/no-generated-empty-object-type -- The empty object is assignable exactly when no input field is required.
    Record<never, never> extends WireInput<CommandAt<P>>
    ? readonly [input?: WireInput<CommandAt<P>>, options?: O]
    : readonly [input: WireInput<CommandAt<P>>, options?: O];

type DepsCode = RegisteredCli extends Cli<string, Commands, infer E> ? E : never;

type CliSettings = RegisteredCli extends Cli<string, Commands, DeclarableCode, infer S> ? S : never;

type CliAuth =
  RegisteredCli extends Cli<string, Commands, DeclarableCode, Shape, infer A> ? A : never;

type CliView = ViewOf<CliSettings, CliAuth>;

type RunCode = Exclude<UndeclarableCode, "UNKNOWN_COMMAND">;

type CheckedCode = [CliSettings] extends [never]
  ? RunCode
  : RunCode | (typeof CONFIGURATION_CODES)[number];

type WaitsForPerson = CliAuth extends { readonly methods: readonly (infer M)[] }
  ? Extract<M, WaitingMethod>
  : never;

type SignInCode = [WaitsForPerson] extends [never]
  ? (typeof SIGN_IN_CODES)[number]
  : (typeof SIGN_IN_CODES | typeof RENEWAL_CODES)[number];

type FrameworkCode = [CliAuth] extends [never] ? CheckedCode : CheckedCode | SignInCode;

/** A factory `testCli` builds the Dependencies with instead of the CLI's own; any factory while no `Register['deps']` exists. */
export type ReplacementFactory = [Deps] extends [never]
  ? (view: CliView) => unknown
  : // oxlint-disable-next-line typescript/no-unnecessary-type-arguments -- CliView is the default until the app registers a CLI with settings.
    DepsFactory<DepsCode, CliView>;

type ReachableCode<D> =
  | (D extends { readonly errors: readonly (infer E extends ErrorCode)[] } ? E : never)
  // oxlint-disable-next-line typescript/no-redundant-type-constituents -- DepsCode is never for a CLI without a deps factory.
  | DepsCode
  | FrameworkCode;

type DataOf<D> = D extends { readonly output: infer O } ? Delivered<O> : never;

type MetaOf<D> = D extends { readonly output: Collection<z.ZodObject, boolean> }
  ? RunMeta & CollectionMeta
  : RunMeta;

type PlanOf<D> = D extends { readonly planOutput?: infer PO extends z.core.$ZodType }
  ? z.output<PO>
  : never;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type DryRunFlag<D> = [PlanOf<D>] extends [never]
  ? { readonly dryRun?: never }
  : { readonly dryRun?: boolean };

type KeyFlag<D> = D extends { readonly execution: { readonly idempotency: "keyed" } }
  ? { readonly idempotencyKey?: string }
  : { readonly idempotencyKey?: never };

type OutputFlag<D> = D extends { readonly output: infer O } ? OutputFlags<O> : never;

type PagingFlags<P extends boolean> = true extends P
  ? { readonly limit?: number; readonly cursor?: string; readonly all?: boolean }
  : { readonly limit?: never; readonly cursor?: never; readonly all?: never };

type CollectionFlag<D> = D extends {
  readonly output: Collection<infer I extends z.ZodObject, infer P extends boolean>;
}
  ? { readonly fields?: readonly (keyof I["shape"] & string)[] } & PagingFlags<P>
  : { readonly fields?: never } & PagingFlags<false>;

type ProfileFlag = [CliSettings] extends [never]
  ? { readonly profile?: never }
  : { readonly profile?: string };

type FlagsOf<D> = Simplify<
  { readonly yes?: boolean; readonly timeout?: string } & ProfileFlag &
    DryRunFlag<D> &
    KeyFlag<D> &
    OutputFlag<D> &
    CollectionFlag<D>
>;

/** The Framework flags a typed run of the command at `P` may pass, each only where the command offers it. */
export type RunFlags<P> = FlagsOf<CommandAt<P>>;

/** Flags as a typed run passes them: any key outside `RunFlags<P>` is an error. */
export type ExactFlags<P, F> = F & { readonly [K in Exclude<keyof F, keyof RunFlags<P>>]: never };

type EnvelopeOf<D, R extends boolean> = R extends true
  ? DryRunEnvelope<PlanOf<D>, ReachableCode<D>>
  : RunEnvelope<DataOf<D>, ReachableCode<D>, MetaOf<D>>;

export type CommandEnvelope<P, R extends boolean> = EnvelopeOf<CommandAt<P>, R>;

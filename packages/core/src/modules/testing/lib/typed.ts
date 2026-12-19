import type { z } from "zod";

import type { Register } from "../../../index.ts";
import type { Shape } from "../../binding/binding.ts";
import type { Cli, LoadedCommand } from "../../definition/define.ts";
import type { ErrorCode, FrameworkOnlyCode } from "../../envelope/catalog.ts";
import type { DryRunEnvelope, RunEnvelope } from "../../envelope/envelope.ts";
import type { Delivered, OutputFlags } from "../../schema/resource.ts";

type RegisterMissing =
  "Typed runs need the CLI registered: declare module '@aclx/core' { interface Register { cli: typeof cli } }";

type RegisteredCli = Register extends { readonly cli: infer C } ? C : never;

type Leaves<C> =
  C extends Cli<string, infer K>
    ? {
        [P in keyof K & string]: readonly [P, Awaited<ReturnType<K[P]>>["default"]];
      }[keyof K & string]
    : never;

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
  ? readonly [input?: unknown, options?: O]
  : // oxlint-disable-next-line typescript/no-generated-empty-object-type -- The empty object is assignable exactly when no input field is required.
    Record<never, never> extends WireInput<CommandAt<P>>
    ? readonly [input?: WireInput<CommandAt<P>>, options?: O]
    : readonly [input: WireInput<CommandAt<P>>, options?: O];

type ReachableCode<D> =
  | (D extends { readonly errors: readonly (infer E extends ErrorCode)[] } ? E : never)
  | Exclude<FrameworkOnlyCode, "UNKNOWN_COMMAND">;

type DataOf<D> = D extends { readonly output: infer O } ? Delivered<O> : never;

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

type FlagsOf<D> = Simplify<{ readonly yes?: boolean } & DryRunFlag<D> & KeyFlag<D> & OutputFlag<D>>;

/** The Framework flags a typed run of the command at `P` may pass, each only where the command offers it. */
export type RunFlags<P> = FlagsOf<CommandAt<P>>;

/** Flags as a typed run passes them: any key outside `RunFlags<P>` is an error. */
export type ExactFlags<P, F> = F & { readonly [K in Exclude<keyof F, keyof RunFlags<P>>]: never };

type EnvelopeOf<D, R extends boolean> = R extends true
  ? DryRunEnvelope<PlanOf<D>, ReachableCode<D>>
  : RunEnvelope<DataOf<D>, ReachableCode<D>>;

export type CommandEnvelope<P, R extends boolean> = EnvelopeOf<CommandAt<P>, R>;

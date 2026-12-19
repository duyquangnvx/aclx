import type { z } from "zod";

import {
  type DeclarableCode,
  type DeclaredEffect,
  type Idempotency,
  isDeclarableCode,
  type RecoveryStrategy,
} from "../envelope/catalog.ts";
import type { Failed, HandlerOutcome } from "../envelope/fail.ts";
import { checkTypePlacement } from "../schema/placement.ts";
import type { DirectionChecks, Returned } from "../schema/resource.ts";
import type { FileRef } from "../workspace/workspace.ts";
import {
  type BindingOptions,
  checkBinding,
  type IdempotencyKey,
  type Shape,
} from "../binding/binding.ts";
import type { AliasLetter, BindingChecks } from "../binding/checks.ts";
import { checkCommandNames, type CommandNameChecks } from "../command-tree/names.ts";

/** What a command does to business state (ADR 0002); `confirm` defaults to true for `destructive`, false for `write`. */
export type Execution<I = Readonly<Record<string, unknown>>> =
  | { readonly effect: "read"; readonly idempotency?: never; readonly confirm?: never }
  | {
      readonly effect: "write" | "destructive";
      readonly idempotency: Idempotency;
      readonly confirm?: boolean | ((input: NoInfer<I>) => boolean);
    };

type ConfirmMethod = { check(input: Readonly<Record<string, unknown>>): boolean }["check"];

type LoadedExecution =
  | { readonly effect: "read"; readonly idempotency?: never; readonly confirm?: never }
  | {
      readonly effect: "write" | "destructive";
      readonly idempotency: Idempotency;
      readonly confirm?: boolean | ConfirmMethod;
    };

type MayHaveApplied = Exclude<HandlerOutcome, "not_applied">;

type Strategy = RecoveryStrategy | undefined;

type HandlerFailure<E extends DeclarableCode, X extends DeclaredEffect> = X extends {
  readonly effect: "read";
}
  ? Failed<E, "not_applied", Strategy>
  : "natural" extends X["idempotency"]
    ? Failed<E, HandlerOutcome, Strategy>
    : Failed<E, "not_applied", Strategy> | Failed<E, MayHaveApplied, Exclude<Strategy, "retry">>;

type MaybePromise<T> = Promise<T> | T;

/** Files a handler hands to the framework. */
export interface Artifacts {
  ref(path: string): Promise<FileRef>;
}

type Input<I extends Shape> = z.output<z.ZodObject<I>>;

type KeyArgs<X extends DeclaredEffect> = X extends { readonly idempotency: "keyed" }
  ? { readonly idempotencyKey: IdempotencyKey | undefined }
  : unknown;

type PlanArgs<I extends Shape, X extends DeclaredEffect> = {
  readonly input: Input<I>;
  readonly artifacts: Artifacts;
} & KeyArgs<X>;

type RunArgs<I extends Shape, X extends DeclaredEffect, PO extends z.core.$ZodType> = PlanArgs<
  I,
  X
> &
  ([PO] extends [never] ? unknown : { readonly plan: z.output<PO> });

type HandlerReturn<
  O extends z.core.$ZodType,
  X extends DeclaredEffect,
  E extends DeclarableCode,
> = MaybePromise<NoInfer<Returned<O>> | HandlerFailure<NoInfer<E>, NoInfer<X>>>;

export interface Command<
  I extends Shape,
  O extends z.core.$ZodType,
  X extends Execution<Input<I>>,
  E extends DeclarableCode,
  PO extends z.core.$ZodType,
> {
  readonly description: string;
  readonly input?: I;
  readonly output: O;
  readonly execution: X;
  readonly errors: readonly E[];
  readonly cli?: BindingOptions;
  readonly planOutput?: PO;
  readonly plan?: (args: PlanArgs<I, X>) => MaybePromise<z.input<PO>>;
  run(args: RunArgs<I, X, PO>): HandlerReturn<O, X, E>;
}

type NoPlan = { readonly planOutput?: never; readonly plan?: never };

type PlanPairing<
  I extends Shape,
  X extends DeclaredEffect,
  PO extends z.core.$ZodType,
> = X extends { readonly effect: "read" }
  ? NoPlan
  : [PO] extends [never]
    ? NoPlan
    : {
        readonly planOutput: PO;
        readonly plan: (
          args: PlanArgs<NoInfer<I>, NoInfer<X>>,
        ) => MaybePromise<z.input<NoInfer<PO>>>;
      };

type CommandDefinition<
  I extends Shape,
  O extends z.core.$ZodType,
  X extends Execution<Input<I>>,
  E extends DeclarableCode,
  PO extends z.core.$ZodType,
  P extends readonly string[],
  F extends readonly string[],
> = Omit<Command<I, O, X, E, PO>, "errors" | "cli" | "planOutput" | "plan" | "run"> & {
  readonly errors?: readonly E[];
  readonly cli?: {
    readonly positional?: P;
    readonly alias?: { readonly [K in Exclude<keyof I & string, P[number]>]?: AliasLetter };
    readonly file?: F;
  };
  readonly planOutput?: PO;
  run(args: RunArgs<NoInfer<I>, NoInfer<X>, NoInfer<PO>>): HandlerReturn<O, X, E>;
} & PlanPairing<I, X, PO>;

type LoadedArgs = {
  readonly input: Readonly<Record<string, unknown>>;
  readonly artifacts: Artifacts;
  readonly idempotencyKey?: IdempotencyKey | undefined;
  readonly plan?: unknown;
};

/**
 * Any command as the pipeline loads it, whatever its input, output, Execution, errors and plan. Its `confirm`,
 * `plan` and `run` are method types, whose parameters TypeScript compares bivariantly, so every command fits.
 */
export type LoadedCommand = {
  readonly description: string;
  readonly input?: Shape;
  readonly output: z.core.$ZodType;
  readonly execution: LoadedExecution;
  readonly errors: readonly DeclarableCode[];
  readonly cli?: BindingOptions;
  readonly planOutput?: z.core.$ZodType;
  plan?(args: LoadedArgs): unknown;
  run(args: LoadedArgs): unknown;
};

export type CommandLoader = () => Promise<{ readonly default: LoadedCommand }>;

export type Commands = Readonly<Record<string, CommandLoader>>;

export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

/** A path relative to the package root, or `false` to turn the Shipped resource off. */
export type ShippedPath = `./${string}` | false;

export interface Cli<N extends string = string, C extends Commands = Commands> {
  readonly name: N;
  readonly commands: C;
  readonly docs?: ShippedPath;
  readonly changelog?: ShippedPath;
  readonly context?: () => Json;
  readonly outputBudget?: number;
}

export function defineCommand<
  O extends z.core.$ZodType,
  const X extends Execution<Input<I>>,
  const E extends DeclarableCode = never,
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- An omitted input is the empty shape, so the handler input has no keys.
  const I extends Shape = Record<never, never>,
  const P extends readonly (keyof I & string)[] = [],
  const F extends readonly (keyof I & string)[] = [],
  PO extends z.core.$ZodType = never,
>(
  definition: CommandDefinition<I, O, X, E, PO, P, F> &
    BindingChecks<I, P, F> &
    DirectionChecks<I, O>,
): Command<I, O, X, E, NoInfer<PO>> {
  if ((definition.plan === undefined) !== (definition.planOutput === undefined)) {
    throw new TypeError(
      "defineCommand() expected plan and planOutput together, got only one of them",
    );
  }
  checkTypePlacement(definition.input ?? {}, definition.output);
  checkBinding(definition.input ?? {}, definition.cli);
  const errors = definition.errors ?? [];
  const rejected = errors.filter((code: string) => !isDeclarableCode(code));
  if (rejected.length > 0) {
    throw new TypeError(
      `defineCommand() expected errors to list catalog codes a handler may return, got ${rejected.join(", ")}`,
    );
  }
  return { ...definition, errors };
}

export function defineCli<const N extends string, const C extends Commands>(
  definition: Cli<N, C> & CommandNameChecks<C>,
): Cli<N, C> {
  checkCommandNames(definition.commands);
  const { outputBudget } = definition;
  if (outputBudget !== undefined && !(Number.isSafeInteger(outputBudget) && outputBudget > 0)) {
    throw new TypeError(
      `defineCli() expected outputBudget to be a positive whole number of bytes, got ${outputBudget}`,
    );
  }
  return definition;
}

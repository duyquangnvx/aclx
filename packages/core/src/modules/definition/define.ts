import type { z } from "zod";

import {
  type DeclarableCode,
  type DeclaredEffect,
  type Idempotency,
  isDeclarableCode,
  type RecoveryStrategy,
} from "../envelope/catalog.ts";
import type { Failed, HandlerOutcome } from "../envelope/fail.ts";
import {
  type CollectionArgs,
  type CollectionChecks,
  checkCollectionOutput,
} from "../schema/collection.ts";
import { checkTypePlacement } from "../schema/placement.ts";
import type { DirectionChecks, Returned } from "../schema/resource.ts";
import type { Dirs } from "../workspace/dirs.ts";
import {
  checkDeps,
  type DepsChecks,
  type DepsDeclaration,
  type DepsModule,
  type WithDeps,
} from "./deps.ts";
import type { FileRef } from "../workspace/workspace.ts";
import {
  type BindingOptions,
  checkBinding,
  type IdempotencyKey,
  type Shape,
} from "../binding/binding.ts";
import type { AliasLetter, BindingChecks } from "../binding/checks.ts";
import {
  checkCommandNames,
  type CommandNameChecks,
  type GroupNameChecks,
} from "../command-tree/names.ts";
import { type Commands, GROUP, type Group } from "../command-tree/tree.ts";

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

type FrameworkArgs = {
  readonly artifacts: Artifacts;
  readonly warn: (message: string) => void;
  readonly dirs: Dirs;
};

type KeyArgs<X extends DeclaredEffect> = X extends { readonly idempotency: "keyed" }
  ? { readonly idempotencyKey: IdempotencyKey | undefined }
  : unknown;

type PlanArgs<I extends Shape, O, X extends DeclaredEffect> = WithDeps<
  { readonly input: Input<I> } & FrameworkArgs & KeyArgs<X> & CollectionArgs<O>
>;

type RunArgs<I extends Shape, O, X extends DeclaredEffect, PV> = PlanArgs<I, O, X> &
  ([PV] extends [never] ? unknown : { readonly plan: PV });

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
  PV extends Json,
> {
  readonly description: string;
  readonly input?: I;
  readonly output: O;
  readonly execution: X;
  readonly errors: readonly E[];
  readonly cli?: BindingOptions;
  readonly plan?: (args: PlanArgs<I, O, X>) => MaybePromise<PV>;
  run(args: RunArgs<I, O, X, PV>): HandlerReturn<O, X, E>;
}

type CommandDefinition<
  I extends Shape,
  O extends z.core.$ZodType,
  X extends Execution<Input<I>>,
  E extends DeclarableCode,
  PV extends Json,
  P extends readonly string[],
  F extends readonly string[],
> = Omit<Command<I, O, X, E, PV>, "errors" | "cli" | "plan" | "run"> & {
  readonly errors?: readonly E[];
  readonly cli?: {
    readonly positional?: P;
    readonly alias?: { readonly [K in Exclude<keyof I & string, P[number]>]?: AliasLetter };
    readonly file?: F;
  };
  readonly plan?: X extends { readonly effect: "read" }
    ? never
    : (args: PlanArgs<NoInfer<I>, NoInfer<O>, NoInfer<X>>) => MaybePromise<PV>;
  run(args: RunArgs<NoInfer<I>, NoInfer<O>, NoInfer<X>, NoInfer<PV>>): HandlerReturn<O, X, E>;
};

type LoadedArgs = FrameworkArgs & {
  readonly input: Readonly<Record<string, unknown>>;
  readonly deps?: unknown;
  readonly idempotencyKey?: IdempotencyKey | undefined;
  readonly plan?: unknown;
  readonly fields?: readonly string[];
  readonly paging?: { readonly limit: number; readonly cursor: string | undefined };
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

export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

/** A path relative to the package root, or `false` to turn the Shipped resource off. */
export type ShippedPath = `./${string}` | false;

export interface Cli<
  N extends string = string,
  C extends Commands = Commands,
  E extends DeclarableCode = DeclarableCode,
> {
  readonly name: N;
  readonly commands: C;
  readonly deps?: DepsDeclaration<E>;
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
  PV extends Json = never,
>(
  definition: CommandDefinition<I, O, X, E, PV, P, F> &
    BindingChecks<I, P, F> &
    DirectionChecks<I, O> &
    CollectionChecks<O, X>,
): Command<I, O, X, E, PV> {
  checkTypePlacement(definition.input ?? {}, definition.output);
  checkBinding(definition.input ?? {}, definition.cli);
  checkCollectionOutput(definition.output, definition.execution.effect);
  const errors = definition.errors ?? [];
  const rejected = errors.filter((code: string) => !isDeclarableCode(code));
  if (rejected.length > 0) {
    throw new TypeError(
      `defineCommand() expected errors to list catalog codes a handler may return, got ${rejected.join(", ")}`,
    );
  }
  return { ...definition, errors };
}

/** Groups commands under one name with a description that `--help` shows without loading them. */
export function defineGroup<const C extends Commands>(
  definition: { readonly description: string; readonly commands: C } & GroupNameChecks<C>,
): Group<C> {
  checkCommandNames(definition.commands, "defineGroup");
  return { [GROUP]: true, description: definition.description, commands: definition.commands };
}

export function defineCli<
  const N extends string,
  const C extends Commands,
  const E extends DeclarableCode = never,
  M extends DepsModule = never,
>(
  definition: Omit<Cli<N, C, E>, "deps"> & {
    readonly deps?: DepsDeclaration<E, M>;
  } & CommandNameChecks<C> &
    DepsChecks<E, M>,
): Cli<N, C, E> {
  checkCommandNames(definition.commands, "defineCli");
  checkDeps(definition.deps);
  const { outputBudget } = definition;
  if (outputBudget !== undefined && !(Number.isSafeInteger(outputBudget) && outputBudget > 0)) {
    throw new TypeError(
      `defineCli() expected outputBudget to be a positive whole number of bytes, got ${outputBudget}`,
    );
  }
  return definition;
}

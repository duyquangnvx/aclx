import type { z } from "zod";

import {
  type DeclarableCode,
  type Idempotency,
  isDeclarableCode,
  type RecoveryStrategy,
} from "../envelope/catalog.ts";
import type { Failed, HandlerOutcome } from "../envelope/fail.ts";
import type { Returned } from "../schema/resource.ts";
import type { FileRef } from "../workspace/workspace.ts";
import { type BindingOptions, checkBinding, type Shape } from "../binding/binding.ts";
import type { AliasLetter, BindingChecks } from "../binding/checks.ts";
import { checkCommandNames, type CommandNameChecks } from "../command-tree/names.ts";

export type Execution =
  | { readonly effect: "read"; readonly idempotency?: never }
  | { readonly effect: "write" | "destructive"; readonly idempotency: Idempotency };

type MayHaveApplied = Exclude<HandlerOutcome, "not_applied">;

type Strategy = RecoveryStrategy | undefined;

type HandlerFailure<E extends DeclarableCode, X extends Execution> = X extends {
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

type RunArgs<I extends Shape> = { readonly input: Input<I>; readonly artifacts: Artifacts };

export interface Command<
  I extends Shape,
  O extends z.ZodType,
  X extends Execution,
  E extends DeclarableCode,
> {
  readonly description: string;
  readonly input?: I;
  readonly output: O;
  readonly execution: X;
  readonly errors: readonly E[];
  readonly cli?: BindingOptions;
  run(
    args: RunArgs<I>,
  ): MaybePromise<NoInfer<Returned<O>> | HandlerFailure<NoInfer<E>, NoInfer<X>>>;
}

type CommandDefinition<
  I extends Shape,
  O extends z.ZodType,
  X extends Execution,
  E extends DeclarableCode,
  P extends readonly string[],
  F extends readonly string[],
> = Omit<Command<I, O, X, E>, "errors" | "cli" | "run"> & {
  readonly errors?: readonly E[];
  readonly cli?: {
    readonly positional?: P;
    readonly alias?: { readonly [K in Exclude<keyof I & string, P[number]>]?: AliasLetter };
    readonly file?: F;
  };
  run(
    args: RunArgs<NoInfer<I>>,
  ): MaybePromise<NoInfer<Returned<O>> | HandlerFailure<NoInfer<E>, NoInfer<X>>>;
};

/** Any command as the pipeline loads it, whatever its input, output, Execution and errors. */
export type LoadedCommand = {
  readonly description: string;
  readonly input?: Shape;
  readonly output: z.ZodType;
  readonly execution: Execution;
  readonly errors: readonly DeclarableCode[];
  readonly cli?: BindingOptions;
  run(args: RunArgs<Shape>): unknown;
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
  O extends z.ZodType,
  const X extends Execution,
  const E extends DeclarableCode = never,
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- An omitted input is the empty shape, so the handler input has no keys.
  const I extends Shape = Record<never, never>,
  const P extends readonly (keyof I & string)[] = [],
  const F extends readonly (keyof I & string)[] = [],
>(definition: CommandDefinition<I, O, X, E, P, F> & BindingChecks<I, P, F>): Command<I, O, X, E> {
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

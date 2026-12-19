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

/** What the framework passes to a handler. */
export type RunArgs = { readonly artifacts: Artifacts };

export interface Command<O extends z.ZodType, X extends Execution, E extends DeclarableCode> {
  readonly description: string;
  readonly output: O;
  readonly execution: X;
  readonly errors: readonly E[];
  readonly run: (
    args: RunArgs,
  ) => MaybePromise<NoInfer<Returned<O>> | HandlerFailure<NoInfer<E>, NoInfer<X>>>;
}

type CommandDefinition<O extends z.ZodType, X extends Execution, E extends DeclarableCode> = Omit<
  Command<O, X, E>,
  "errors"
> & { readonly errors?: readonly E[] };

/** Any command as the pipeline loads it, whatever its output, Execution and errors. */
export type LoadedCommand = {
  readonly description: string;
  readonly output: z.ZodType;
  readonly execution: Execution;
  readonly errors: readonly DeclarableCode[];
  readonly run: (args: RunArgs) => unknown;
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
}

export function defineCommand<
  O extends z.ZodType,
  const X extends Execution,
  const E extends DeclarableCode = never,
>(definition: CommandDefinition<O, X, E>): Command<O, X, E> {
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
  definition: Cli<N, C>,
): Cli<N, C> {
  return definition;
}

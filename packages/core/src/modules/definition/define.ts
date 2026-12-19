import type { z } from "zod";

export type Execution = { readonly effect: "read" };

export interface Command<O extends z.ZodType = z.ZodType> {
  readonly description: string;
  readonly output: O;
  readonly execution: Execution;
  readonly run: () => Promise<NoInfer<z.input<O>>> | NoInfer<z.input<O>>;
}

export type CommandLoader = () => Promise<{ readonly default: Command }>;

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

export function defineCommand<O extends z.ZodType>(definition: Command<O>): Command<O> {
  return definition;
}

export function defineCli<const N extends string, const C extends Commands>(
  definition: Cli<N, C>,
): Cli<N, C> {
  return definition;
}

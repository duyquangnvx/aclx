import type { z } from "zod";

import { type BindingOptions, checkBinding, type Shape } from "../binding/binding.ts";
import type { BindingChecks, Letter } from "../binding/checks.ts";

export type Execution = { readonly effect: "read" };

type Input<I extends Shape> = z.output<z.ZodObject<I>>;

type RunArgs<I extends Shape> = { readonly input: Input<I> };

export interface Command<I extends Shape = Shape, O extends z.ZodType = z.ZodType> {
  readonly description: string;
  readonly input?: I;
  readonly output: O;
  readonly execution: Execution;
  readonly cli?: BindingOptions;
  run(args: RunArgs<I>): Promise<NoInfer<z.input<O>>> | NoInfer<z.input<O>>;
}

type CommandDefinition<I extends Shape, O extends z.ZodType, P extends readonly string[]> = {
  readonly description: string;
  readonly input?: I;
  readonly output: O;
  readonly execution: Execution;
  readonly cli?: {
    readonly positional?: P;
    readonly alias?: { readonly [K in Exclude<keyof I & string, P[number]>]?: Letter };
  };
  run(args: RunArgs<NoInfer<I>>): Promise<NoInfer<z.input<O>>> | NoInfer<z.input<O>>;
};

export type CommandLoader = () => Promise<{ readonly default: Command }>;

export type Commands = Readonly<Record<string, CommandLoader>>;

export interface Cli<N extends string = string, C extends Commands = Commands> {
  readonly name: N;
  readonly commands: C;
}

export function defineCommand<
  O extends z.ZodType,
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- An omitted input is the empty shape, so the handler input has no keys.
  const I extends Shape = Record<never, never>,
  const P extends readonly (keyof I & string)[] = [],
>(definition: CommandDefinition<I, O, P> & BindingChecks<I, P>): Command<I, O> {
  checkBinding(definition.input ?? {}, definition.cli);
  return definition;
}

export function defineCli<const N extends string, const C extends Commands>(
  definition: Cli<N, C>,
): Cli<N, C> {
  return definition;
}

import { z } from "zod";

import {
  type DeclarableCode,
  type Json,
  type DeclaredEffect,
  type Idempotency,
  isDeclarableCode,
  type RecoveryStrategy,
} from "../envelope/catalog.ts";
import type { Secrets } from "../binding/secrets.ts";
import type { Failed, HandlerOutcome, InvalidInput, JudgedFlag } from "../envelope/fail.ts";
import type { Warning } from "../envelope/envelope.ts";
import type { Pending } from "../envelope/pending.ts";
import type { Refusal } from "../envelope/refusal.ts";
import {
  type Collection,
  type CollectionArgs,
  type CollectionChecks,
  checkCollectionOutput,
} from "../schema/collection.ts";
import { checkTypePlacement } from "../schema/placement.ts";
import type { DirectionChecks, Returned, ReturnedData } from "../schema/resource.ts";
import type { Dirs } from "../workspace/dirs.ts";
import {
  checkDeps,
  type DepsChecks,
  type DepsDeclaration,
  type DepsModule,
  type FactoryCode,
  type ViewOf,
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
import type { SettingsChecks } from "../settings/checks.ts";
import type { Choice } from "../settings/profiles.ts";
import { checkSettings } from "../settings/settings.ts";
import { type AuthChecks, type AuthDeclaration, checkAuth } from "./auth.ts";
import type { InputExportChecks } from "./input-export.ts";

/** The most a command may do to business state, whatever its input; `confirm` defaults to true for `destructive`, false for `write`. */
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

/** Whether a command needs Confirmation: never, always, or as its `confirm` function decides for an input. */
export type ConfirmationRule = "never" | "always" | ConfirmMethod;

export function confirmationRule(execution: LoadedExecution): ConfirmationRule {
  if (execution.effect === "read") return "never";
  const { confirm = execution.effect === "destructive" } = execution;
  if (typeof confirm === "function") return confirm;
  return confirm ? "always" : "never";
}

type MayHaveApplied = Exclude<HandlerOutcome, "not_applied">;

type Strategy = RecoveryStrategy | undefined;

type HandlerFailure<E extends DeclarableCode, X extends DeclaredEffect> = X extends {
  readonly effect: "read";
}
  ? Failed<E, "not_applied", Strategy>
  : "natural" extends X["idempotency"]
    ? Failed<E, HandlerOutcome, Strategy>
    : Failed<E, "not_applied", Strategy> | Failed<E, MayHaveApplied, Exclude<Strategy, "retry">>;

type FlagOf<O> = CollectionArgs<O> extends { readonly paging: unknown } ? JudgedFlag : never;

type InputRefused<I extends Shape, O> = InvalidInput<keyof I & string, FlagOf<O>>;

type MaybePromise<T> = Promise<T> | T;

/** Files a handler hands to the framework. */
export interface Artifacts {
  ref(path: string): Promise<FileRef>;
}

type Input<I extends Shape> = z.output<z.ZodObject<I>>;

/** A sample call `--help` renders as a command line and `checkCli` parses and round-trips; input only, never Framework flags. */
export type Example<D = Readonly<Record<string, unknown>>> = {
  readonly description: string;
  readonly input: D;
};

type ExampleOf<I extends Shape> = Example<z.input<z.ZodObject<I>>>;

type FrameworkArgs = {
  readonly artifacts: Artifacts;
  readonly warn: (message: string) => void;
  readonly dirs: Dirs;
  readonly signal: AbortSignal;
};

type KeyArgs<X extends DeclaredEffect> = X extends { readonly idempotency: "keyed" }
  ? { readonly idempotencyKey: IdempotencyKey | undefined }
  : unknown;

type PlanArgs<I extends Shape, O, X extends DeclaredEffect> = WithDeps<
  { readonly input: Input<I> } & FrameworkArgs & KeyArgs<X> & CollectionArgs<O>
>;

type RunArgs<I extends Shape, O, X extends DeclaredEffect, PO extends z.core.$ZodType> = PlanArgs<
  I,
  O,
  X
> &
  ([PO] extends [never] ? unknown : { readonly plan: z.output<PO> });

type LiteralHint =
  | ""
  | 0
  | 0n
  | false
  | readonly [LiteralHint?, ...LiteralHint[]]
  | { readonly [key: string]: LiteralHint };

type PendingResult<O> = O extends Collection<z.ZodObject, boolean> ? never : Pending<Returned<O>>;

type HandlerReturn<
  I extends Shape,
  O extends z.core.$ZodType,
  X extends DeclaredEffect,
  E extends DeclarableCode,
  Hint = never,
> = MaybePromise<
  | NoInfer<Hint>
  | NoInfer<Returned<O>>
  | PendingResult<NoInfer<O>>
  // oxlint-disable-next-line typescript/no-redundant-type-constituents -- FactoryCode is never until the app registers Register['deps'].
  | HandlerFailure<NoInfer<E> | FactoryCode, NoInfer<X>>
  | InputRefused<NoInfer<I>, NoInfer<O>>
>;

type PlanFailure<I extends Shape, O, PO extends z.core.$ZodType, E extends DeclarableCode> = [
  PO,
] extends [never]
  ? never
  : | // oxlint-disable-next-line typescript/no-redundant-type-constituents -- FactoryCode is never until the app registers Register['deps'].
      Failed<NoInfer<E> | FactoryCode, "not_applied", Strategy>
    | InputRefused<NoInfer<I>, NoInfer<O>>;

type PlanReturn<
  I extends Shape,
  O,
  PO extends z.core.$ZodType,
  E extends DeclarableCode,
  Hint = never,
> = MaybePromise<NoInfer<Hint> | ReturnedData<NoInfer<PO>> | PlanFailure<I, O, PO, E>>;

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
  readonly auth?: false;
  readonly errors: readonly E[];
  readonly cli?: BindingOptions;
  readonly examples?: readonly ExampleOf<I>[];
  readonly planOutput?: PO;
  readonly plan?: (args: PlanArgs<I, O, X>) => PlanReturn<I, O, PO, E>;
  run(args: RunArgs<I, O, X, PO>): HandlerReturn<I, O, X, E>;
}

type NoPlan = {
  readonly planOutput?: never;
  readonly plan?: {
    readonly "aclx: a plan needs a planOutput, on a command that is not read": never;
  };
};

type PlanPairing<X extends DeclaredEffect, PO extends z.core.$ZodType> = X extends {
  readonly effect: "read";
}
  ? NoPlan
  : [PO] extends [never]
    ? NoPlan
    : { readonly planOutput: PO; readonly plan: unknown };

type CommandDefinition<
  I extends Shape,
  O extends z.core.$ZodType,
  X extends Execution<Input<I>>,
  E extends DeclarableCode,
  PO extends z.core.$ZodType,
  P extends readonly string[],
  F extends readonly string[],
  S extends readonly string[],
  Hint,
> = Omit<Command<I, O, X, E, PO>, "errors" | "cli" | "examples" | "planOutput" | "plan" | "run"> & {
  readonly errors?: readonly E[];
  readonly examples?: readonly ExampleOf<NoInfer<I>>[];
  readonly cli?: {
    readonly positional?: P;
    readonly alias?: {
      readonly [K in Exclude<keyof I & string, P[number] | S[number]>]?: AliasLetter;
    };
    readonly file?: F;
    readonly secret?: S;
  };
  readonly planOutput?: PO;
  readonly plan?: (
    args: PlanArgs<NoInfer<I>, NoInfer<O>, NoInfer<X>>,
  ) => PlanReturn<I, O, PO, E, Hint>;
  run(
    args: RunArgs<NoInfer<I>, NoInfer<O>, NoInfer<X>, NoInfer<PO>>,
  ): HandlerReturn<I, O, X, E, Hint>;
} & PlanPairing<X, PO>;

/** Does the work and keeps the process alive until it is over, also when the Run is stopped meanwhile. Rejects without starting it once the Run is stopped or over. */
export type Outlast = <T>(work: () => Promise<T>) => Promise<T>;

type LoadedArgs = FrameworkArgs & {
  readonly input: Readonly<Record<string, unknown>>;
  readonly deps?: unknown;
  readonly idempotencyKey?: IdempotencyKey | undefined;
  readonly plan?: unknown;
  readonly fields?: readonly string[];
  readonly paging?: { readonly limit: number; readonly cursor: string | undefined };
  readonly profile?: Choice;
  readonly report?: (warning: Warning) => void;
  readonly secrets?: Secrets;
  readonly outlast?: Outlast;
};

/**
 * What a command under `self` does with the Profile of the Run: it takes the name of one as its `argument`, acts on what
 * that Profile has `stored`, whatever token is in the environment, has it `shown`, also when nothing decides it, or
 * leaves it `unused`.
 */
export type ProfileUse = "argument" | "stored" | "shown" | "unused";

/**
 * Any command as the pipeline loads it, whatever its input, output, Execution, errors and plan. Its `confirm`,
 * `plan` and `run` are method types, whose parameters TypeScript compares bivariantly, so every command fits.
 * Only a command under `self` has `profile` and `refusal`, and gets the Profile of the Run, a way to report a warning
 * of the framework, the Secrets of the Run and `outlast` as arguments of its handler. `profile` is `unused` when left out. `refusal` ends the Run before the input is read.
 */
export type LoadedCommand = {
  readonly description: string;
  readonly input?: Shape;
  readonly output: z.core.$ZodType;
  readonly execution: LoadedExecution;
  readonly auth?: false;
  readonly errors: readonly DeclarableCode[];
  readonly cli?: BindingOptions;
  readonly examples?: readonly Example[];
  readonly planOutput?: z.core.$ZodType;
  readonly profile?: ProfileUse;
  readonly refusal?: Refusal;
  plan?(args: LoadedArgs): unknown;
  run(args: LoadedArgs): unknown;
};

/** A command module as its loader resolves it; `input` is typed `unknown` here so that the check of `defineCli` stays off the command tree. */
export type CommandLoader = () => Promise<{ readonly default: unknown; readonly input?: unknown }>;

const loadedCommandSchema = () =>
  z.looseObject({
    description: z.string(),
    output: z.instanceof(z.core.$ZodType),
    execution: z.looseObject({ effect: z.enum(["read", "write", "destructive"]) }),
    errors: z.array(z.string()),
    run: z.custom<LoadedCommand["run"]>((value) => typeof value === "function"),
  });

/** Takes a loaded command module's default export as a command, or throws when it is not one `defineCommand` returns. */
export function loadedCommand(path: string, exported: unknown): LoadedCommand {
  if (!isLoadedCommand(exported)) {
    throw new TypeError(
      `Expected the module of '${path}' to default-export the command defineCommand() returns`,
    );
  }
  return exported;
}

function isLoadedCommand(value: unknown): value is LoadedCommand {
  return loadedCommandSchema().safeParse(value).success;
}

/** A path relative to the package root, or `false` to turn the Shipped resource off. */
export type ShippedPath = `./${string}` | false;

type ReservedContextKey = {
  readonly environment?: "aclx: 'environment' is a key of the CLI context that the framework fills in; use another key";
};

type AppContext =
  | Exclude<Json, { readonly [key: string]: Json }>
  | ({ readonly [key: string]: Json } & ReservedContextKey);

export interface Cli<
  N extends string = string,
  C extends Commands = Commands,
  E extends DeclarableCode = DeclarableCode,
  S extends Shape = Shape,
  A extends AuthDeclaration = AuthDeclaration,
> {
  readonly name: N;
  readonly settings?: S;
  readonly auth?: A;
  readonly commands: C;
  readonly deps?: DepsDeclaration<E>;
  readonly docs?: ShippedPath;
  readonly changelog?: ShippedPath;
  readonly skills?: ShippedPath;
  readonly context?: () => AppContext;
  readonly outputBudget?: number;
}

/**
 * Declares one command; its module also exports the same `input` object. When `plan` and `run` are called, and what
 * a thrown error becomes, is in `docs/runs.md` of this package.
 */
export function defineCommand<
  O extends z.core.$ZodType,
  const X extends Execution<Input<I>>,
  const E extends DeclarableCode = never,
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- An omitted input is the empty shape, so the handler input has no keys.
  const I extends Shape = Record<never, never>,
  const P extends readonly (keyof I & string)[] = [],
  const F extends readonly (keyof I & string)[] = [],
  const S extends readonly (keyof I & string)[] = [],
  PO extends z.core.$ZodType = never,
  Hint extends LiteralHint = never,
>(
  definition: CommandDefinition<I, O, X, E, PO, P, F, S, Hint> &
    BindingChecks<I, P, F, S> &
    DirectionChecks<I, O> &
    CollectionChecks<O, X>,
): Command<I, O, X, E, NoInfer<PO>> {
  if ((definition.plan === undefined) !== (definition.planOutput === undefined)) {
    throw new TypeError(
      "defineCommand() expected plan and planOutput together, got only one of them",
    );
  }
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Hint` is inferred from nothing, so it is always `never` (ADR 0005), which TypeScript cannot know here.
  return { ...definition, errors } as Command<I, O, X, E, NoInfer<PO>>;
}

/** Groups commands under one name with a description that `--help` shows without loading them. */
export function defineGroup<const C extends Commands>(
  definition: { readonly description: string; readonly commands: C } & GroupNameChecks<C>,
): Group<C> {
  checkCommandNames(definition.commands, "defineGroup");
  return { [GROUP]: true, description: definition.description, commands: definition.commands };
}

/** Declares a CLI: its commands and groups, its Settings (`docs/settings.md` of this package), whether they need a sign-in (`docs/signing-in.md`) and the Dependencies its handlers receive (`docs/dependencies.md`). */
export function defineCli<
  const N extends string,
  const C extends Commands,
  const E extends DeclarableCode = never,
  M extends DepsModule = never,
  const S extends Shape = never,
  const A extends AuthDeclaration = never,
>(
  definition: Omit<Cli<N, C, E>, "deps" | "settings" | "auth"> & {
    readonly settings?: S;
    readonly auth?: A;
    readonly deps?: DepsDeclaration<E, M>;
  } & CommandNameChecks<C> &
    InputExportChecks<C> &
    SettingsChecks<S> &
    AuthChecks<S, A> &
    DepsChecks<E, M, ViewOf<S, A>>,
): Cli<N, C, E, S, A> {
  checkCommandNames(definition.commands, "defineCli");
  if (definition.settings !== undefined) checkSettings(definition.settings);
  checkAuth(definition);
  checkDeps(definition.deps);
  const { outputBudget } = definition;
  if (outputBudget !== undefined && !(Number.isSafeInteger(outputBudget) && outputBudget > 0)) {
    throw new TypeError(
      `defineCli() expected outputBudget to be a positive whole number of bytes, got ${outputBudget}`,
    );
  }
  return definition;
}

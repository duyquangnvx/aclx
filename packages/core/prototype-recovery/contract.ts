import type { z } from "zod";
import type {
  Cli,
  Command,
  DeclarableCode,
  Execution,
  IdempotencyKey,
  RecoveryStrategy,
  Suggestion,
} from "@aclx/core";
import type { WithDeps } from "./.probe/modules/definition/deps.ts";
import type { ModuleAt, RegisteredPath } from "./.probe/modules/definition/register.ts";
import type { Returned } from "./.probe/modules/schema/resource.ts";

type Shape = z.core.$ZodShape;
type Values<I extends Shape> = z.output<z.ZodObject<I>>;
type Maybe<T> = Promise<T> | T;
type Context = WithDeps<{ signal: AbortSignal }>;
type Mode = "none" | "natural" | "keyed";
type Key<M extends Mode> = M extends "keyed" ? { idempotencyKey: IdempotencyKey } : unknown;
type Strategy = RecoveryStrategy | "resume";
type Terminal = "manual" | "none";
type Advice<M extends Mode, Check extends boolean> =
  | { outcome: "applied"; strategy?: "none" }
  | {
      outcome: "not_applied";
      strategy?: Terminal | "correct_input" | (M extends "keyed" ? "retry_same_key" : "retry");
    }
  | {
      outcome?: "unknown";
      strategy?:
        | Terminal
        | (M extends "natural" ? "retry" : M extends "keyed" ? "retry_same_key" : never)
        | (Check extends true ? "reconcile" : never);
    };

type Failure<E extends DeclarableCode, A> = { code: E; command?: Suggestion } & A;
export declare function fail<
  const E extends DeclarableCode,
  const A extends {
    outcome?: "applied" | "unknown" | "not_applied";
    strategy?: Strategy;
    command?: Suggestion;
    cause?: "network" | "upstream";
  },
>(code: E, options: A): A & { code: E };

type Path = RegisteredPath<never>;
type ReadTarget<P> = P extends string
  ? ModuleAt<P> extends { execution: { effect: "read" } }
    ? P
    : never
  : never;
type Wire<P extends string> =
  ModuleAt<P> extends { input: infer I extends Shape } ? z.input<z.ZodObject<I>> : never;
export declare function next<const P extends ReadTarget<Path>>(
  path: P,
  input: Wire<NoInfer<P>>,
): Suggestion;
export declare function run(cli: Cli, options?: { signal?: AbortSignal }): Promise<void>;

type Scope<I> = "none" | ((ctx: Context & { input: I }) => Maybe<Readonly<Record<string, string>>>);
type Retention<I, K extends keyof I> = {
  scope: Scope<Pick<I, K>>;
  retain: readonly K[];
  inspect: readonly NoInfer<K>[];
  dataVersion: number;
  inputVersion: number;
};
type Finding =
  | { verdict: "applied" | "not_applied" }
  | {
      verdict: "inconclusive";
      cause:
        | "pending"
        | "not_visible"
        | "ambiguous"
        | "insufficient_evidence"
        | "conflicting_evidence";
      retryAfterMs?: number;
    };
type Base<
  I extends Shape,
  O extends z.ZodType,
  E extends DeclarableCode,
  X extends Execution<Values<I>>,
> = {
  description: string;
  input: I;
  output: O;
  execution: X & { timeoutMs?: number };
  errors: readonly E[];
};
type Write<I> = Extract<Execution<I>, { effect: "write" | "destructive" }>;
type Business<B extends z.ZodType> = [B] extends [never]
  ? { business?: never }
  : {
      business: { schema: B; resolve(ctx: Context): Maybe<z.input<NoInfer<B>>> };
    };
type WithBusiness<B extends z.ZodType> = [B] extends [never] ? unknown : { business: z.output<B> };
type CheckArgs<I, R> = Context & { input: I; evidence: R; candidate?: string };
export declare function defineCommand<
  I extends Shape,
  O extends z.ZodType,
  const E extends DeclarableCode,
  const X extends Write<Values<I>>,
  K extends keyof Values<I>,
  R extends z.ZodType,
  C extends "none" | ((ctx: CheckArgs<Pick<Values<I>, K>, z.output<R>>) => Maybe<Finding>),
  B extends z.ZodType = never,
>(
  d: Base<I, O, E, X> & {
    recovery: Retention<Values<I>, K> &
      Business<B> &
      (X["idempotency"] extends "keyed"
        ? {
            protection(
              ctx: Context & Key<"keyed"> & { original: z.output<R>; proposed: z.output<R> },
            ): Maybe<"protected" | "unprotected">;
          }
        : unknown) & {
        evidence: R;
        prepare(
          ctx: Context & { input: Values<I> } & Key<X["idempotency"]> & WithBusiness<B>,
        ): Maybe<z.input<R>>;
        reconcile: C;
      };
    run(
      ctx: Context & { input: Values<I>; evidence: z.output<R> } & Key<X["idempotency"]> &
        WithBusiness<B>,
    ): Maybe<
      | Returned<NoInfer<O>>
      | Failure<NoInfer<E>, Advice<X["idempotency"], C extends "none" ? false : true>>
    >;
  },
): Pick<Command<I, O, X, E, never>, "execution" | "input" | "output" | "errors">;

export declare function defineCommand<
  I extends Shape,
  O extends z.ZodType,
  const E extends DeclarableCode,
  const X extends Write<Values<I>> & { idempotency: "none" | "natural" },
>(
  d: Base<I, O, E, X> & {
    recovery: { scope: "none"; reconcile: "none" };
    run(
      ctx: Context & { input: Values<I> },
    ): Maybe<Returned<NoInfer<O>> | Failure<NoInfer<E>, Advice<X["idempotency"], false>>>;
  },
): Pick<Command<I, O, X, E, never>, "execution" | "input" | "output" | "errors">;

type StepSpec<I> = {
  needs: readonly (keyof I)[];
  idempotency: Mode;
  evidence: z.ZodType;
  data: z.ZodType;
};
type Specs<I> = Readonly<Record<string, StepSpec<I>>>;
type Progress<D> = { kind: "done"; data: D } | { kind: "blocked" | "failed" };
type StepCall<I, S extends StepSpec<I>, E extends DeclarableCode> = {
  prepare(
    ctx: Context & { input: Pick<I, S["needs"][number]>; previous?: z.output<S["evidence"]> },
  ): Maybe<z.input<S["evidence"]> | Failure<E, { outcome: "not_applied" }>>;
  lookup?(
    ctx: Context & { evidence: z.output<S["evidence"]> },
  ): Maybe<z.input<S["data"]> | undefined>;
  perform(
    ctx: Context & { input: Pick<I, S["needs"][number]>; evidence: z.output<S["evidence"]> } & Key<
        S["idempotency"]
      >,
  ): Maybe<z.input<S["data"]> | Failure<E, Advice<S["idempotency"], false>>>;
} & (S["idempotency"] extends "keyed"
  ? {
      key(): string;
      protection(
        ctx: Context &
          Key<"keyed"> & { original: z.output<S["evidence"]>; proposed: z.output<S["evidence"]> },
      ): Maybe<"protected" | "unprotected">;
    }
  : { key?: never; protection?: never });
type Steps<I, T extends Specs<I>, E extends DeclarableCode> = {
  required(this: void, id: keyof T): boolean;
  step<P extends keyof T>(
    this: void,
    id: P,
    callbacks: StepCall<I, T[NoInfer<P>], E>,
  ): Promise<Progress<z.output<T[P]["data"]>>>;
};
type CheckSet<T extends Readonly<Record<string, { evidence: z.ZodType }>>> = {
  [P in keyof T]: { stepId: P; evidence: z.output<T[P]["evidence"]> };
}[keyof T];
export declare function defineCommand<
  I extends Shape,
  O extends z.ZodType,
  const E extends DeclarableCode,
  const X extends Write<Values<I>>,
  K extends keyof Values<I>,
  const T extends Specs<Values<I>>,
>(
  d: Base<I, O, E, X> & {
    recovery: Retention<Values<I>, K> & {
      steps: T;
      required(ctx: Context & { input: Values<I> }): readonly (keyof NoInfer<T>)[];
      reconcile:
        | "none"
        | ((
            ctx: Context & { uncertain: readonly CheckSet<T>[] },
          ) => Maybe<readonly (Finding & { stepId: keyof T })[]>);
    };
    run(ctx: Context & Steps<Values<I>, T, NoInfer<E>>): Maybe<Returned<NoInfer<O>> | undefined>;
  },
): Pick<Command<I, O, X, E, never>, "execution" | "input" | "output" | "errors">;

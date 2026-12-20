import type { z } from "zod";

type Spec<I> = {
  needs: readonly (keyof I)[];
  idempotency: "natural" | "none";
  target?: z.ZodType;
  evidence: z.ZodType;
  data: z.ZodType;
};
type Specs<I> = Readonly<Record<string, Spec<I>>>;
type Target<S> = S extends { target: infer T extends z.ZodType }
  ? { readonly target: z.output<T> }
  : unknown;
type Entry<K, S> = { readonly name: K; readonly stepId: string } & Target<S>;
type Selection<T> = {
  [K in keyof T]: T[K] extends { target: z.ZodType } ? Entry<K, T[K]> : K;
}[keyof T];
type Item<T extends Specs<never>> = {
  [K in keyof T]: Entry<K, T[K]> & { evidence: z.output<T[K]["evidence"]> };
}[keyof T];
type Finding = { stepId: string } & (
  | { verdict: "applied" | "not_applied" }
  | { verdict: "inconclusive"; cause: "insufficient_evidence" | "conflicting_evidence" }
);
type Context<D> = { deps: D; signal: AbortSignal };
type Args<I, S extends Spec<I>, D> = Context<D> &
  Target<S> & { input: Pick<I, S["needs"][number]> };
type Blocked = { kind: "blocked"; cause: string };
type Call<I, S extends Spec<I>, D> = {
  prepare(
    ctx: Args<I, S, D> & { previous?: z.output<S["evidence"]> },
  ): Promise<z.input<S["evidence"]> | Blocked>;
  perform(
    ctx: Args<I, S, D> & { evidence: z.output<S["evidence"]> },
  ): Promise<z.input<S["data"]> | Blocked>;
};
type Progress<D> = { kind: "done"; data: D } | Blocked | { kind: "failed" };
type Name<R> = R extends { name: infer K } ? K : R;
type Repeated<T> = {
  [K in keyof T]: T[K] extends { target: z.ZodType } ? K : never;
}[keyof T];
type Targets<T> = [Repeated<T>] extends [never]
  ? unknown
  : {
      targets<K extends Repeated<T>>(this: void, name: K): readonly Entry<K, T[K]>[];
    };
export type Steps<I, T extends Specs<I>, D> = Targets<T> & {
  required(this: void, name: Exclude<keyof T, Repeated<T>>): boolean;
  step<const R extends Selection<T>, S extends T[Name<R> & keyof T] = T[Name<R> & keyof T]>(
    this: void,
    ref: R,
    callbacks: Call<I, NoInfer<S>, D>,
  ): Promise<Progress<z.output<S["data"]>>>;
};

export declare function command<
  I,
  D,
  P extends z.ZodType,
  const T extends Specs<I>,
  C extends keyof I,
  A extends keyof I,
  H extends keyof I,
>(definition: {
  input: z.ZodType<I>;
  planOutput: P;
  plan(ctx: Context<D> & { input: I }): Promise<z.input<P>>;
  execution: {
    effect: "destructive";
    idempotency: "natural";
    confirm: { needs: readonly C[]; check(input: Pick<I, C>): boolean };
  };
  recovery: {
    dataVersion: number;
    retain: readonly (keyof I)[];
    scope: {
      needs: readonly A[];
      resolve(ctx: Context<D> & { input: Pick<I, A> }): Promise<string>;
    };
    common: readonly H[];
    steps: T;
    required(
      ctx: Context<D> & { input: I; plan: z.output<P> },
    ): readonly Selection<NoInfer<T>>[] | Blocked;
    reconcile(
      ctx: Context<D> & { uncertain: readonly Item<NoInfer<T>>[] },
    ): Promise<readonly Finding[]>;
  };
  run(
    ctx: Context<D> & { input: Pick<I, H> } & Steps<I, T, D>,
  ): Promise<Blocked | readonly string[]>;
}): void;

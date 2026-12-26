import type { z } from "zod";

import type { Shape } from "./lib/plan.ts";
import type { RESERVED_ALIAS, ReservedFlag } from "./reserved.ts";

type Chars<S extends string> = S extends `${infer C}${infer R}` ? C | Chars<R> : never;

type Lower = Chars<"abcdefghijklmnopqrstuvwxyz">;

export type Letter = Lower | Uppercase<Lower>;

export type AliasLetter = Exclude<Letter, typeof RESERVED_ALIAS>;

type IsCapital<C extends string> = C extends Lowercase<C> ? false : true;

type HasDoubleCapital<
  S extends string,
  Previous extends boolean = false,
> = S extends `${infer C}${infer R}`
  ? [Previous, IsCapital<C>] extends [true, true]
    ? true
    : HasDoubleCapital<R, IsCapital<C>>
  : false;

type IsBadKey<K extends string> = K extends `${string}${"_" | "-"}${string}`
  ? true
  : HasDoubleCapital<K>;

type StartsWithCapital<K extends string> = K extends `${infer C}${string}` ? IsCapital<C> : false;

export type FlagOf<K extends string> = K extends `${infer C}${infer R}`
  ? `${IsCapital<C> extends true ? `-${Lowercase<C>}` : C}${FlagOf<R>}`
  : "";

/** The type-level `keyFault`: `never` for a sound key. */
export type KeyFaultOf<K extends string> =
  StartsWithCapital<K> extends true
    ? "leading-capital"
    : IsBadKey<K> extends true
      ? "unsplittable"
      : never;

type KeyProblem<K extends string, P extends readonly unknown[]> = [KeyFaultOf<K>] extends [never]
  ? K extends P[number]
    ? never
    : FlagOf<K> extends ReservedFlag
      ? `Input key '${K}' binds to --${FlagOf<K>}, a Reserved name`
      : never
  : KeyFaultOf<K> extends "leading-capital"
    ? `Input key '${K}' must not start with a capital; each capital binds to '-' plus its lower case`
    : `Input key '${K}' must not have two capitals in a row, '_' or '-'; each capital binds to '-' plus its lower case`;

type KeyErrors<I extends Shape, P extends readonly unknown[]> = {
  readonly [K in keyof I & string as [KeyProblem<K, P>] extends [never] ? never : K]: KeyProblem<
    K,
    P
  >;
};

export type ScalarWire = string | number | boolean;

export type Wire<I extends Shape, K extends keyof I> = Exclude<z.input<I[K]>, null | undefined>;

type IsOptional<I extends Shape, K extends keyof I> =
  undefined extends z.input<I[K]> ? true : false;

type PositionalProblem<
  I extends Shape,
  P extends readonly unknown[],
  SeenOptional extends boolean = false,
> = P extends readonly [infer K extends keyof I & string, ...infer Rest]
  ? | ([Wire<I, K>] extends [ScalarWire]
        ? never
        : [Wire<I, K>] extends [readonly ScalarWire[]]
          ? Rest extends readonly []
            ? never
            : `Positional '${K}' is an array, so it must be the last positional`
          : `Positional '${K}' must be a scalar field or an array of scalars`)
    | ([SeenOptional, IsOptional<I, K>] extends [true, false]
        ? `Positional '${K}' is required, so it must come before every optional positional`
        : never)
    | PositionalProblem<I, Rest, SeenOptional extends true ? true : IsOptional<I, K>>
  : never;

type FileProblem<
  I extends Shape,
  F extends readonly unknown[],
  P extends readonly unknown[],
> = F[number] extends infer K
  ? K extends keyof I & string
    ? string extends K
      ? never
      : K extends P[number]
        ? `cli.file '${K}' names a positional, which has no flag`
        : [Wire<I, K>] extends [string]
          ? FlagOf<K> extends infer Flag extends string
            ? `${Flag}-file` extends ReservedFlag
              ? `cli.file '${K}' binds to --${Flag}-file, a Reserved name`
              : never
            : never
          : `cli.file '${K}' must name a string field`
    : never
  : never;

type SecretProblem<
  I extends Shape,
  S extends readonly unknown[],
  P extends readonly unknown[],
  F extends readonly unknown[],
> = S[number] extends infer K
  ? K extends keyof I & string
    ? string extends K
      ? never
      : K extends P[number]
        ? `cli.secret '${K}' names a positional, whose value is on the command line`
        : K extends F[number]
          ? `cli.secret '${K}' is also in cli.file; list it only in cli.secret`
          : [Wire<I, K>] extends [string]
            ? never
            : `cli.secret '${K}' must name a string field`
    : never
  : never;

type BindingError<Problem extends string> = { readonly "Binding error": Problem };

/** Rejects the Binding mistakes that are cheap to type with a message on the offending property. */
export type BindingChecks<
  I extends Shape,
  P extends readonly unknown[],
  F extends readonly unknown[],
  S extends readonly unknown[],
> = {
  readonly input?: KeyErrors<I, P>;
  readonly cli?: {
    readonly positional?: [PositionalProblem<I, P>] extends [never]
      ? unknown
      : BindingError<PositionalProblem<I, P>>;
    readonly file?: [FileProblem<I, F, P>] extends [never]
      ? unknown
      : BindingError<FileProblem<I, F, P>>;
    readonly secret?: [SecretProblem<I, S, P, F>] extends [never]
      ? unknown
      : BindingError<SecretProblem<I, S, P, F>>;
  };
};

import type { z } from "zod";

import type { Collection, ReturnedPage } from "./collection.ts";
import {
  defineType,
  type InputUnsupported,
  type OutputUnsupported,
  type SidesOf,
  type SourceBrand,
} from "./lib/define-type.ts";
import { file } from "./lib/file-type.ts";
import { image } from "./lib/image-type.ts";
import type { Below, Levels, SearchDepth } from "./lib/levels.ts";
import type { Opaque, ReturnedData } from "./lib/returned-data.ts";

export type {
  DeliverIo,
  OpenedFile,
  Resolution,
  ResolveIo,
  ResourceType,
  TypeDefinition,
} from "./lib/define-type.ts";
export { resourceTypeOf } from "./lib/define-type.ts";
export type { FileSource } from "./lib/file-type.ts";
export type { ImageFormat } from "./lib/image-header.ts";
export type { ImageRef, ImageSource } from "./lib/image-type.ts";
export type { ReturnedData } from "./lib/returned-data.ts";

/** Resource types: schemas for files the framework resolves or delivers, and `defineType` to make more. */
export const t: {
  readonly file: typeof file;
  readonly image: typeof image;
  readonly defineType: typeof defineType;
} = { file, image, defineType };

/** The delivery flags an output allows a caller: `--output` only when the whole output is one Resource type or a Collection. */
export type OutputFlags<O> =
  O extends Collection<z.ZodObject, boolean>
    ? { readonly output?: string }
    : [SidesOf<O>] extends [never]
      ? { readonly output?: never }
      : { readonly output?: string };

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type OptionalKeys<M> = { [K in keyof M]-?: undefined extends M[K] ? K : never }[keyof M];

type WithOptional<M> = Simplify<
  { [K in Exclude<keyof M, OptionalKeys<M>>]: M[K] } & { [K in OptionalKeys<M>]?: M[K] }
>;

type IsAny<T> = 0 extends 1 & T ? true : false;

type HidesSource<T, L extends Levels = SearchDepth> =
  IsAny<T> extends true
    ? false
    : T extends SourceBrand
      ? true
      : T extends Opaque
        ? false
        : L extends 0
          ? false
          : T extends object
            ? true extends { [K in keyof T]-?: HidesSource<T[K], Below<L>> }[keyof T]
              ? true
              : false
            : false;

/** Whether a schema is a Resource type or holds one. */
export type HoldsResource<F extends z.core.$ZodType> = HidesSource<z.output<F>>;

interface UnsupportedOutput {
  readonly "aclx: a Resource type in output may sit only in z.object, z.array, z.union, .optional() or .nullable()": never;
}

type Walk<F> = [SidesOf<F>] extends [never]
  ? F extends z.ZodOptional<infer G>
    ? Returned<G> | undefined
    : F extends z.ZodNullable<infer G>
      ? Returned<G> | null
      : F extends z.ZodArray<infer G>
        ? readonly Returned<G>[]
        : F extends z.ZodObject<infer S>
          ? WithOptional<{ [K in keyof S]: Returned<S[K]> }>
          : F extends z.ZodUnion<infer O extends readonly z.core.$ZodType[]>
            ? Returned<O[number]>
            : UnsupportedOutput
  : SidesOf<F> extends { readonly content: infer C }
    ? C
    : never;

/** What a handler returns for an output schema: a page for a Collection, Content where it declares a Resource type, plain data elsewhere. */
export type Returned<F> =
  F extends Collection<z.ZodObject, boolean>
    ? ReturnedPage<F>
    : F extends z.core.$ZodType
      ? true extends HidesSource<z.output<F>>
        ? Walk<F>
        : ReturnedData<F>
      : never;

type Lacks<F, Side extends "source" | "content", Missing, L extends Levels = SearchDepth> = [
  SidesOf<F>,
] extends [never]
  ? L extends 0
    ? false
    : F extends z.ZodOptional<infer G>
      ? Lacks<G, Side, Missing, Below<L>>
      : F extends z.ZodNullable<infer G>
        ? Lacks<G, Side, Missing, Below<L>>
        : F extends z.ZodArray<infer G>
          ? Lacks<G, Side, Missing, Below<L>>
          : F extends z.ZodObject<infer S>
            ? true extends { [K in keyof S]-?: Lacks<S[K], Side, Missing, Below<L>> }[keyof S]
              ? true
              : false
            : F extends z.ZodUnion<infer O extends readonly z.core.$ZodType[]>
              ? Lacks<O[number], Side, Missing, Below<L>>
              : false
  : SidesOf<F> extends { readonly [K in Side]: infer X }
    ? [X] extends [Missing]
      ? true
      : false
    : false;

type InputProblem<I> = true extends {
  [K in keyof I]-?: Lacks<I[K], "source", InputUnsupported>;
}[keyof I]
  ? { readonly "aclx: a Resource type in input has no input side": never }
  : unknown;

type OutputProblem<O> =
  true extends Lacks<O, "content", OutputUnsupported>
    ? { readonly "aclx: a Resource type in output has no output side": never }
    : unknown;

type ItemsProblem<O> =
  O extends Collection<infer Item, boolean>
    ? true extends HoldsResource<Item>
      ? {
          readonly output: {
            readonly "Output error": "The items of a collection() are plain data: return one file from a command of its own, or return the list with its files in a z.object output";
          };
        }
      : unknown
    : unknown;

type PlanProblem<PO extends z.core.$ZodType> = [PO] extends [never]
  ? unknown
  : true extends HoldsResource<PO>
    ? {
        readonly planOutput: {
          readonly "Output error": "A plan is plain data: describe the file instead of declaring a Resource type, such as by its name";
        };
      }
    : unknown;

/** Rejects a Resource type placed in a direction its definition has no side for, in the items of a Collection or in a plan. */
export type PlacementChecks<I, O, PO extends z.core.$ZodType> = InputProblem<I> &
  OutputProblem<O> &
  ItemsProblem<O> &
  PlanProblem<PO>;

type Deliver<F> = [SidesOf<F>] extends [never]
  ? F extends z.ZodOptional<infer G>
    ? Delivered<G> | undefined
    : F extends z.ZodNullable<infer G>
      ? Delivered<G> | null
      : F extends z.ZodArray<infer G>
        ? Delivered<G>[]
        : F extends z.ZodObject<infer S>
          ? WithOptional<{ [K in keyof S]: Delivered<S[K]> }>
          : F extends z.ZodUnion<infer O extends readonly z.core.$ZodType[]>
            ? Delivered<O[number]>
            : UnsupportedOutput
  : SidesOf<F> extends { readonly reference: infer R }
    ? R
    : never;

/** What `data` holds for an output schema: a reference where it declares a Resource type, the schema's output elsewhere. */
export type Delivered<F> = F extends z.core.$ZodType
  ? true extends HidesSource<z.output<F>>
    ? Deliver<F>
    : z.output<F>
  : never;

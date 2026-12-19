import { z } from "zod";

import type { FileRef } from "../workspace/workspace.ts";
import type { Collection, ReturnedPage } from "./collection.ts";
import { type FileContent, isContent } from "./content.ts";
import { assertSafeName, type SafeName } from "./lib/names.ts";

declare const outputSide: unique symbol;
declare const sourceBrand: unique symbol;

interface Source {
  readonly [sourceBrand]: true;
}

type ResourceType<C, R> = z.ZodCustom<Source, string> & {
  readonly [outputSide]: { readonly content: C; readonly reference: R };
};

export type ResourceTypeSpec = { readonly name?: string; readonly mimeType?: string };

const specs = new WeakMap<object, ResourceTypeSpec>();

/** The Resource type behind a schema, kept through `.describe()` and `.meta()`, which copy the schema but share its definition. */
export function resourceTypeOf(schema: z.core.$ZodType): ResourceTypeSpec | undefined {
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 core schemas expose their definition only through `_zod`.
  return specs.get(schema._zod.def);
}

function makeResourceType<C, R>(
  spec: ResourceTypeSpec,
  accepts: (value: unknown) => boolean,
): ResourceType<C, R> {
  const schema = z.custom(accepts);
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 core schemas expose their definition only through `_zod`.
  specs.set(schema._zod.def, spec);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The output side is a type-only marker with no runtime value to check.
  return schema as unknown as ResourceType<C, R>;
}

type FileOptions<N extends string> = {
  readonly mimeType?: string;
  readonly name?: SafeName<N>;
};

function file<const N extends string = never>(
  options: FileOptions<N> = {},
): ResourceType<FileContent, FileRef> {
  const { name, mimeType } = options;
  if (name !== undefined) assertSafeName(name, "t.file()");
  return makeResourceType(
    { ...(name === undefined ? {} : { name }), ...(mimeType === undefined ? {} : { mimeType }) },
    isContent,
  );
}

/** Resource types: schemas for files the framework resolves or delivers. */
export const t: { readonly file: typeof file } = { file };

/** The delivery flags an output allows a caller: `--output` only when the whole output is one Resource type or a Collection. */
export type OutputFlags<O> = O extends
  | { readonly [outputSide]: unknown }
  | Collection<z.ZodObject, boolean>
  ? { readonly output?: string }
  : { readonly output?: never };

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type OptionalKeys<M> = { [K in keyof M]-?: undefined extends M[K] ? K : never }[keyof M];

type WithOptional<M> = Simplify<
  { [K in Exclude<keyof M, OptionalKeys<M>>]: M[K] } & { [K in OptionalKeys<M>]?: M[K] }
>;

type Opaque = Uint8Array | Date | ((...args: never[]) => unknown);

type HidesSource<T> = T extends Source
  ? true
  : T extends Opaque
    ? false
    : T extends object
      ? true extends { [K in keyof T]-?: HidesSource<T[K]> }[keyof T]
        ? true
        : false
      : false;

interface UnsupportedOutput {
  readonly "aclx: a Resource type in output may sit only in z.object, z.array, z.union, .optional() or .nullable()": never;
}

type Walk<F> = F extends { readonly [outputSide]: { readonly content: infer C } }
  ? C
  : F extends z.ZodOptional<infer G>
    ? Returned<G> | undefined
    : F extends z.ZodNullable<infer G>
      ? Returned<G> | null
      : F extends z.ZodArray<infer G>
        ? readonly Returned<G>[]
        : F extends z.ZodObject<infer S>
          ? WithOptional<{ [K in keyof S]: Returned<S[K]> }>
          : F extends z.ZodUnion<infer O extends readonly z.ZodType[]>
            ? Returned<O[number]>
            : UnsupportedOutput;

/** What a handler returns for an output schema: a page for a Collection, Content where it declares a Resource type, the schema's input elsewhere. */
export type Returned<F> =
  F extends Collection<z.ZodObject, boolean>
    ? ReturnedPage<F>
    : F extends z.ZodType
      ? true extends HidesSource<z.output<F>>
        ? Walk<F>
        : z.input<F>
      : never;

type Deliver<F> = F extends { readonly [outputSide]: { readonly reference: infer R } }
  ? R
  : F extends z.ZodOptional<infer G>
    ? Delivered<G> | undefined
    : F extends z.ZodNullable<infer G>
      ? Delivered<G> | null
      : F extends z.ZodArray<infer G>
        ? Delivered<G>[]
        : F extends z.ZodObject<infer S>
          ? WithOptional<{ [K in keyof S]: Delivered<S[K]> }>
          : F extends z.ZodUnion<infer O extends readonly z.ZodType[]>
            ? Delivered<O[number]>
            : UnsupportedOutput;

/** What `data` holds for an output schema: a File reference where it declares a Resource type, the schema's output elsewhere. */
export type Delivered<F> = F extends z.ZodType
  ? true extends HidesSource<z.output<F>>
    ? Deliver<F>
    : z.output<F>
  : never;

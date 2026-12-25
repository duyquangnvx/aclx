import type { z } from "zod";

/** Values that are not containers of data, which a deep mapped type must leave whole. */
export type Opaque = Uint8Array | Date | ((...args: never[]) => unknown);

type Primitive = string | number | bigint | boolean | symbol | null | undefined;

type DeepReadonly<T> = T extends Primitive | Opaque
  ? T
  : T extends readonly (infer Item)[]
    ? Item[] extends T
      ? readonly DeepReadonly<Item>[]
      : { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

/** The plain data a handler returns for a schema: the schema's input, where arrays and tuples may be `readonly` because the framework only reads them. */
export type ReturnedData<F> = DeepReadonly<z.input<F>>;

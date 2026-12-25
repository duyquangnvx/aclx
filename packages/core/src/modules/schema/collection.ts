import { z } from "zod";

import type { ReturnedData } from "./lib/returned-data.ts";

declare const collectionSide: unique symbol;

type Consistency = "live" | "snapshot";

type Pagination = {
  readonly defaultLimit: number;
  readonly maxLimit: number;
  readonly consistency?: Consistency;
};

type Item = z.ZodObject;

type KeyOf<I extends Item> = keyof I["shape"] & string;

type CollectionOptions<K extends string> = {
  readonly fields?: { readonly default: readonly [K, ...K[]] };
  readonly pagination?: Pagination;
};

/** A Collection output: a list of `I` items, paged by cursor when `P` is true. */
export type Collection<I extends Item, P extends boolean> = z.ZodArray<I> & {
  readonly [collectionSide]: { readonly item: I; readonly paged: P };
};

/** What the pipeline needs to know about a Collection output. */
export type CollectionSpec = {
  readonly item: Item;
  readonly keys: readonly string[];
  readonly fields: readonly string[];
  readonly pagination: Required<Pagination> | undefined;
};

const specs = new WeakMap<object, CollectionSpec>();

/** The Collection behind a schema, kept through `.describe()` and `.meta()`, which copy the schema but share its definition. */
export function collectionOf(schema: z.core.$ZodType): CollectionSpec | undefined {
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 core schemas expose their definition only through `_zod`.
  return specs.get(schema._zod.def);
}

function isLimit(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function paginationOf(pagination: Pagination | undefined): Required<Pagination> | undefined {
  if (pagination === undefined) return undefined;
  const { defaultLimit, maxLimit, consistency = "live" } = pagination;
  if (!isLimit(defaultLimit) || !isLimit(maxLimit) || defaultLimit > maxLimit) {
    throw new TypeError(
      `collection() expected defaultLimit and maxLimit to be positive whole numbers with defaultLimit <= maxLimit, got ${String(defaultLimit)} and ${String(maxLimit)}`,
    );
  }
  return { defaultLimit, maxLimit, consistency };
}

/** Declares a Collection output of `item` objects, which callers narrow with `--fields` and, when paginated, read page by page. */
export function collection<
  I extends Item,
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Omitted options are the empty object: no default fields and no pagination.
  const O extends CollectionOptions<KeyOf<I>> = Record<never, never>,
>(
  item: I,
  options?: O,
): Collection<I, O extends { readonly pagination: Pagination } ? true : false> {
  if (!(item instanceof z.ZodObject)) {
    throw new TypeError("collection() expected its item to be a z.object");
  }
  const keys = Object.keys(item.shape);
  const fields = options?.fields?.default ?? keys;
  const unknown = fields.filter((name) => !keys.includes(name));
  if (fields.length === 0 || unknown.length > 0) {
    throw new TypeError(
      `collection() expected fields.default to name keys of the item (${keys.join(", ")}), got ${fields.join(", ") || "none"}`,
    );
  }
  const schema = z.array(item);
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 core schemas expose their definition only through `_zod`.
  specs.set(schema._zod.def, {
    item,
    keys,
    fields,
    pagination: paginationOf(options?.pagination),
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The Collection side is a type-only marker with no runtime value to check.
  return schema as unknown as Collection<
    I,
    O extends { readonly pagination: Pagination } ? true : false
  >;
}

/** Keeps only `fields` of a returned item, then validates what is left against those fields of the item schema. */
export function projector(
  spec: CollectionSpec,
  fields: readonly string[],
): (item: unknown) => z.ZodSafeParseResult<unknown> {
  const shape: Readonly<Record<string, z.core.$ZodType | undefined>> = spec.item.shape;
  const picked = z.object(
    Object.fromEntries(
      fields.flatMap((field) => {
        const schema = shape[field];
        return schema === undefined ? [] : [[field, schema]];
      }),
    ),
  );
  return (item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      return picked.safeParse(item);
    const kept = fields.filter((field) => Object.hasOwn(item, field));
    return picked.safeParse(
      Object.fromEntries(kept.map((field) => [field, Reflect.get(item, field)])),
    );
  };
}

type PageOptions = { readonly nextCursor?: string | null; readonly total?: number };

/** One page of a Collection, as a handler returns it. */
export class Page<T> {
  readonly #items: readonly T[];
  readonly nextCursor: string | null;
  readonly total: number | undefined;

  constructor(items: readonly T[], options: PageOptions) {
    const { nextCursor = null, total } = options;
    if (total !== undefined && !(Number.isSafeInteger(total) && total >= 0)) {
      throw new TypeError(`page() expected total to be a whole number >= 0, got ${String(total)}`);
    }
    this.#items = items;
    this.nextCursor = nextCursor;
    this.total = total;
  }

  get items(): readonly T[] {
    return this.#items;
  }
}

/** Returns a Collection page: its items, the cursor of the next page (none at the end) and the total when known. */
export function page<const T>(items: readonly T[], options: PageOptions = {}): Page<T> {
  return new Page(items, options);
}

function holdsCollection(schema: z.core.$ZodType): boolean {
  return (
    collectionOf(schema) !== undefined ||
    ((schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) &&
      holdsCollection(schema.unwrap())) ||
    (schema instanceof z.ZodArray && holdsCollection(schema.element)) ||
    (schema instanceof z.ZodObject && Object.values(schema.shape).some(holdsCollection)) ||
    (schema instanceof z.ZodUnion && schema.options.some(holdsCollection))
  );
}

/** Throws when an output holds a Collection below its top, or a non-`read` command declares a paginated one. */
export function checkCollectionOutput(output: z.core.$ZodType, effect: string): void {
  const spec = collectionOf(output);
  if (spec === undefined ? holdsCollection(output) : holdsCollection(spec.item)) {
    throw new TypeError("defineCommand() expected a collection() to be the whole output");
  }
  if (spec?.pagination !== undefined && effect !== "read") {
    throw new TypeError(
      `defineCommand() expected a paginated collection() only on a read command, got effect '${effect}'`,
    );
  }
}

type Holds<F> = F extends { readonly [collectionSide]: unknown }
  ? true
  : F extends z.ZodOptional<infer G> | z.ZodNullable<infer G> | z.ZodArray<infer G>
    ? Holds<G>
    : F extends z.ZodObject<infer S>
      ? true extends { [K in keyof S]-?: Holds<S[K]> }[keyof S]
        ? true
        : false
      : F extends z.ZodUnion<infer O extends readonly z.ZodType[]>
        ? Holds<O[number]>
        : false;

/** Rejects a Collection below the top of `output`, and pagination on a command that is not `read`. */
export type CollectionChecks<O, X> = O extends {
  readonly [collectionSide]: { readonly item: infer I; readonly paged: infer P };
}
  ? true extends Holds<I>
    ? { readonly output: { readonly "Output error": "A collection() must be the whole output" } }
    : [P, X] extends [true, { readonly effect: "write" | "destructive" }]
      ? {
          readonly execution: {
            readonly "Output error": "A paginated collection() is allowed only on a read command";
          };
        }
      : unknown
  : true extends Holds<O>
    ? { readonly output: { readonly "Output error": "A collection() must be the whole output" } }
    : unknown;

/** The handler arguments a Collection output adds: the applied `fields`, and `paging` when it is paginated. */
export type CollectionArgs<O> = O extends {
  readonly [collectionSide]: { readonly item: infer I extends Item; readonly paged: infer P };
}
  ? { readonly fields: readonly KeyOf<I>[] } & (P extends true
      ? { readonly paging: { readonly limit: number; readonly cursor: string | undefined } }
      : unknown)
  : unknown;

/** What a handler returns for a Collection output: a page of the item schema's plain data. */
export type ReturnedPage<O> = O extends {
  readonly [collectionSide]: { readonly item: infer I extends Item };
}
  ? Page<ReturnedData<I>>
  : never;

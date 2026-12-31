import { z } from "zod";

import { resourceTypeOf } from "./define-type.ts";

type Wanted = (schema: z.core.$ZodType) => boolean;

function partsIn(value: unknown, seen: Set<unknown>): readonly z.core.$ZodType[] {
  if (typeof value !== "object" || value === null || seen.has(value)) return [];
  seen.add(value);
  if (value instanceof z.core.$ZodType) return [value];
  return Object.values(value).flatMap((item: unknown) => partsIn(item, seen));
}

/** Whether a schema or any part of it is `wanted`, whatever wrapper the part sits in; a repeated part is looked at once. */
export function holdsAnywhere(
  schema: z.core.$ZodType,
  wanted: Wanted,
  seen: Set<unknown> = new Set(),
): boolean {
  if (wanted(schema)) return true;
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 exposes a schema's children only through its `_zod` definition.
  const inside = schema instanceof z.ZodLazy ? schema._zod.innerType : { ...schema._zod.def };
  return partsIn(inside, seen).some((part) => holdsAnywhere(part, wanted, seen));
}

function walkedParts(schema: z.core.$ZodType): readonly z.core.$ZodType[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return [schema.unwrap()];
  if (schema instanceof z.ZodArray) return [schema.element];
  if (schema instanceof z.ZodObject) {
    const shape: Readonly<Record<string, z.core.$ZodType>> = schema.shape;
    return Object.values(shape);
  }
  if (schema instanceof z.ZodUnion) return schema.options;
  return [];
}

/** Like `holdsAnywhere`, but only inside the wrappers a Resource type may sit in: object, array, union, optional and nullable. */
export function holdsInAllowedWrappers(schema: z.core.$ZodType, wanted: Wanted): boolean {
  const seen = new Set<z.core.$ZodType>();
  const search = (part: z.core.$ZodType): boolean => {
    if (seen.has(part)) return false;
    seen.add(part);
    return wanted(part) || walkedParts(part).some(search);
  };
  return search(schema);
}

function isResourceType(schema: z.core.$ZodType): boolean {
  return resourceTypeOf(schema) !== undefined;
}

export function hidesOrHoldsResourceType(schema: z.core.$ZodType): boolean {
  return holdsAnywhere(schema, isResourceType);
}

const known = new WeakMap<z.core.$ZodType, boolean>();

export function holdsResourceType(schema: z.core.$ZodType): boolean {
  const found = known.get(schema) ?? holdsInAllowedWrappers(schema, isResourceType);
  known.set(schema, found);
  return found;
}

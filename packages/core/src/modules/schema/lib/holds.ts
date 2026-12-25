import { z } from "zod";

import { resourceTypeOf } from "./define-type.ts";

function partsOf(schema: z.core.$ZodType): readonly z.core.$ZodType[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return [schema.unwrap()];
  if (schema instanceof z.ZodArray) return [schema.element];
  if (schema instanceof z.ZodObject) {
    const shape: Readonly<Record<string, z.core.$ZodType>> = schema.shape;
    return Object.values(shape);
  }
  if (schema instanceof z.ZodUnion) return schema.options;
  return [];
}

/** Whether a schema or a part of it, at any depth, is `wanted`; a schema that refers to itself is looked at once. */
export function holds(
  schema: z.core.$ZodType,
  wanted: (part: z.core.$ZodType) => boolean,
): boolean {
  const seen = new Set<z.core.$ZodType>();
  const search = (part: z.core.$ZodType): boolean => {
    if (seen.has(part)) return false;
    seen.add(part);
    return wanted(part) || partsOf(part).some(search);
  };
  return search(schema);
}

const known = new WeakMap<z.core.$ZodType, boolean>();

/** Whether a schema is a Resource type or holds one. */
export function holdsResourceType(schema: z.core.$ZodType): boolean {
  const found = known.get(schema) ?? holds(schema, (part) => resourceTypeOf(part) !== undefined);
  known.set(schema, found);
  return found;
}

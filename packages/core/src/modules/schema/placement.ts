import { z } from "zod";

import { resourceTypeOf } from "./lib/define-type.ts";

type Direction = "input" | "output";

type Path = readonly (string | number)[];

const CLOSED_WRAPPERS = "z.object, z.array, z.union, .optional() or .nullable()";

function children(value: unknown, seen: Set<unknown>): z.core.$ZodType[] {
  if (typeof value !== "object" || value === null || seen.has(value)) return [];
  seen.add(value);
  if (value instanceof z.core.$ZodType) return [value];
  return Object.values(value).flatMap((item: unknown) => children(item, seen));
}

function leadsToResourceType(schema: z.core.$ZodType, seen: Set<unknown> = new Set()): boolean {
  if (resourceTypeOf(schema) !== undefined) return true;
  if (schema instanceof z.ZodLazy) {
    return children(schema.unwrap(), seen).some((child) => leadsToResourceType(child, seen));
  }
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 exposes a schema's children only through its `_zod` definition.
  return children({ ...schema._zod.def }, seen).some((child) => leadsToResourceType(child, seen));
}

function check(
  schema: z.core.$ZodType,
  direction: Direction,
  path: Path,
  above: readonly z.core.$ZodType[] = [],
): void {
  if (!leadsToResourceType(schema)) return;
  const where = path.length === 0 ? direction : `${direction} field '${path.join(".")}'`;
  if (above.includes(schema)) {
    throw new Error(
      `defineCommand: ${where} refers back to a schema that holds a Resource type; a schema that refers to itself may hold only plain data`,
    );
  }
  const inside = [...above, schema];
  const type = resourceTypeOf(schema);
  if (type !== undefined) {
    if (type[direction] === undefined) {
      throw new Error(
        `defineCommand: ${where} holds the Resource type '${type.name}', which has no ${direction} side`,
      );
    }
    // oxlint-disable-next-line no-underscore-dangle -- Zod 4 keeps a schema's refinements only in its `_zod` definition.
    if ((schema._zod.def.checks ?? []).length > 0) {
      throw new Error(
        `defineCommand: ${where} refines the Resource type '${type.name}'; only .optional(), .nullable(), .describe() and .meta() apply to one`,
      );
    }
    return;
  }
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    check(schema.unwrap(), direction, path, inside);
  } else if (schema instanceof z.ZodArray) {
    check(schema.element, direction, path, inside);
  } else if (schema instanceof z.ZodObject) {
    const shape: Readonly<Record<string, z.core.$ZodType>> = schema.shape;
    for (const [key, field] of Object.entries(shape))
      check(field, direction, [...path, key], inside);
  } else if (schema instanceof z.ZodUnion) {
    const options: readonly z.core.$ZodType[] = schema.options;
    for (const option of options) check(option, direction, path, inside);
  } else {
    throw new Error(
      `defineCommand: ${where} hides a Resource type in a wrapper other than ${CLOSED_WRAPPERS}`,
    );
  }
}

/** Throws when a Resource type sits in a direction it has no side for, under another wrapper than the closed list, or refined. */
export function checkTypePlacement(
  input: Readonly<Record<string, z.core.$ZodType>>,
  output: z.core.$ZodType,
): void {
  for (const [key, field] of Object.entries(input)) check(field, "input", [key]);
  check(output, "output", []);
}

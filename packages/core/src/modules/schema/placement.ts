import { z } from "zod";

import { resourceTypeOf } from "./lib/define-type.ts";
import { hidesOrHoldsResourceType } from "./lib/holds.ts";

type Direction = "input" | "output";

type Path = readonly (string | number)[];

const CLOSED_WRAPPERS = "z.object, z.array, z.union, .optional() or .nullable()";

const LENGTH_CHECKS: ReadonlySet<string> = new Set(["min_length", "max_length", "length_equals"]);

const INSTEAD_OF_CHECK: Readonly<Record<Direction, string>> = {
  input:
    "which would run before its file is opened. Put the check on a part without the file, or in the handler (in plan, if there is one), which returns fail('INVALID_INPUT', { issues })",
  output:
    "which would run before its file is written. Put the check on a part without the file, or do it in run",
};

function hasCheckOnItsValue(schema: z.core.$ZodType): boolean {
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 keeps a schema's refinements only in its `_zod` definition.
  return (schema._zod.def.checks ?? []).some(({ _zod: { def } }) => !LENGTH_CHECKS.has(def.check));
}

function check(
  schema: z.core.$ZodType,
  direction: Direction,
  path: Path,
  above: readonly z.core.$ZodType[] = [],
): void {
  if (!hidesOrHoldsResourceType(schema)) return;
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
    const { catchall } = schema.def;
    if (catchall !== undefined && hidesOrHoldsResourceType(catchall)) {
      throw new Error(
        `defineCommand: ${where} holds a Resource type in a .catchall(), where no field is declared for its file. Give each file a field of its own, or put a list of files in one`,
      );
    }
  } else if (schema instanceof z.ZodUnion) {
    const options: readonly z.core.$ZodType[] = schema.options;
    for (const option of options) check(option, direction, path, inside);
  } else {
    throw new Error(
      `defineCommand: ${where} hides a Resource type in a wrapper other than ${CLOSED_WRAPPERS}`,
    );
  }
  if (hasCheckOnItsValue(schema)) {
    throw new Error(
      `defineCommand: ${where} has a check on a schema that holds a Resource type, ${INSTEAD_OF_CHECK[direction]}`,
    );
  }
}

/** Throws when a Resource type sits in a direction it has no side for, under another wrapper than the closed list, refined, below a check on what holds it, or inside a schema that refers to itself. */
export function checkTypePlacement(
  input: Readonly<Record<string, z.core.$ZodType>>,
  output: z.core.$ZodType,
): void {
  for (const [key, field] of Object.entries(input)) check(field, "input", [key]);
  check(output, "output", []);
}

import { z } from "zod";

import { collectionOf } from "./collection.ts";
import { resourceTypeOf } from "./lib/define-type.ts";
import { hidesOrHoldsResourceType } from "./lib/holds.ts";
import { ALLOWED_WRAPPERS, wrapperOf } from "./lib/wrappers.ts";

type Direction = "input" | "output";

type Schemas = {
  readonly input?: Readonly<Record<string, z.core.$ZodType>>;
  readonly output: z.core.$ZodType;
  readonly planOutput?: z.core.$ZodType;
};

type Path = readonly (string | number)[];

const CHECKS_THAT_READ_NO_FILE: ReadonlySet<string> = new Set([
  "min_length",
  "max_length",
  "length_equals",
  "describe",
  "meta",
]);

const WITHOUT_ITS_CHECKS =
  "An .extend() keeps the checks of its schema: to leave them out, spread its .shape in a new z.object";

const INSTEAD_OF_CHECK: Readonly<Record<Direction, string>> = {
  input: `which would run before its file is opened. Put the check on a part without the file, or in the handler (in plan, if there is one), which returns fail('INVALID_INPUT', { issues }). ${WITHOUT_ITS_CHECKS}`,
  output: `which would run before its file is written. Put the check on a part without the file, or do it in run. ${WITHOUT_ITS_CHECKS}`,
};

function hasCheckOnItsValue(schema: z.core.$ZodType): boolean {
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 keeps a schema's refinements only in its `_zod` definition.
  const checks = schema._zod.def.checks ?? [];
  return checks.some(({ _zod: { def } }) => !CHECKS_THAT_READ_NO_FILE.has(def.check));
}

function holdsInCatchall(schema: z.core.$ZodType): boolean {
  const catchall = schema instanceof z.ZodObject ? schema.def.catchall : undefined;
  return catchall !== undefined && hidesOrHoldsResourceType(catchall);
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
  const wrapper = wrapperOf(schema);
  if (wrapper === undefined) {
    throw new Error(
      `defineCommand: ${where} hides a Resource type in a wrapper other than ${ALLOWED_WRAPPERS}`,
    );
  }
  for (const part of wrapper.parts) {
    check(part.schema, direction, part.key === null ? path : [...path, part.key], inside);
  }
  if (holdsInCatchall(schema)) {
    throw new Error(
      `defineCommand: ${where} holds a Resource type in a .catchall(), where no field is declared for its file. Give each file a field of its own, or put a list of files in one`,
    );
  }
  if (hasCheckOnItsValue(schema)) {
    throw new Error(
      `defineCommand: ${where} has a check on a schema that holds a Resource type, ${INSTEAD_OF_CHECK[direction]}`,
    );
  }
}

function checkPlainData(output: z.core.$ZodType, planOutput: z.core.$ZodType | undefined): void {
  const collection = collectionOf(output);
  if (collection !== undefined && hidesOrHoldsResourceType(collection.item)) {
    throw new Error(
      "defineCommand: the items of the collection() hold a Resource type, and they are plain data. Return one file from a command of its own, or return the list with its files in a z.object output instead of a collection()",
    );
  }
  if (planOutput !== undefined && hidesOrHoldsResourceType(planOutput)) {
    throw new Error(
      "defineCommand: planOutput holds a Resource type, and a plan is plain data. Describe the file instead, such as by its name",
    );
  }
}

/** Throws when a Resource type sits in a plan or in the items of a Collection, in a direction it has no side for, under another wrapper than the closed list, refined, below a check on what holds it, or inside a schema that refers to itself. */
export function checkTypePlacement({ input = {}, output, planOutput }: Schemas): void {
  checkPlainData(output, planOutput);
  for (const [key, field] of Object.entries(input)) check(field, "input", [key]);
  check(output, "output", []);
}

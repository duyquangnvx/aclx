import { z } from "zod";

import { holdsResourceType } from "./lib/holds.ts";
import { resourceTypeOf } from "./resource.ts";

export type JsonSchema = z.core.JSONSchema.BaseSchema;

type Shape = Readonly<Record<string, z.core.$ZodType>>;

type Io = "input" | "output";

export const VENDOR_PREFIX = "aclx-";

const TYPE_VENDOR_NAME = `${VENDOR_PREFIX}type`;

type Origins = Map<z.core.$ZodType, { readonly from: z.core.$ZodType; readonly extra: JsonSchema }>;

function substituted(schema: z.core.$ZodType, io: Io, origins: Origins): z.core.$ZodType {
  if (!holdsResourceType(schema)) return schema;
  const type = resourceTypeOf(schema);
  const side = io === "input" ? type?.input?.wire : type?.output?.reference;
  if (type !== undefined && side !== undefined) {
    const stand = z.core.util.clone(side);
    origins.set(stand, { from: schema, extra: { [TYPE_VENDOR_NAME]: type.name } });
    return stand;
  }
  const rebuilt = rebuild(schema, io, origins);
  if (rebuilt !== schema) origins.set(rebuilt, { from: schema, extra: {} });
  return rebuilt;
}

function rebuild(schema: z.core.$ZodType, io: Io, origins: Origins): z.core.$ZodType {
  if (schema instanceof z.ZodOptional) {
    const inner = substituted(schema.unwrap(), io, origins);
    return inner === schema.unwrap() ? schema : schema.clone({ ...schema.def, innerType: inner });
  }
  if (schema instanceof z.ZodNullable) {
    const inner = substituted(schema.unwrap(), io, origins);
    return inner === schema.unwrap() ? schema : schema.clone({ ...schema.def, innerType: inner });
  }
  if (schema instanceof z.ZodArray) {
    const element = substituted(schema.element, io, origins);
    return element === schema.element ? schema : schema.clone({ ...schema.def, element });
  }
  if (schema instanceof z.ZodObject) {
    const shape = substitutedShape(schema.shape, io, origins);
    return shape === schema.shape ? schema : schema.clone({ ...schema.def, shape });
  }
  if (schema instanceof z.ZodUnion) {
    const before: readonly z.core.$ZodType[] = schema.options;
    const options = before.map((option) => substituted(option, io, origins));
    return options.every((option, index) => option === before[index])
      ? schema
      : schema.clone({ ...schema.def, options });
  }
  return schema;
}

function substitutedShape(shape: Shape, io: Io, origins: Origins): Shape {
  const entries = Object.entries(shape).map(
    ([key, field]): readonly [string, z.core.$ZodType, boolean] => {
      const replaced = substituted(field, io, origins);
      return [key, replaced, replaced !== field];
    },
  );
  if (!entries.some(([, , changed]) => changed)) return shape;
  return Object.fromEntries(entries.map(([key, field]) => [key, field]));
}

function generate(schema: z.core.$ZodType, io: Io, origins: Origins): JsonSchema {
  return z.toJSONSchema(schema, {
    io,
    unrepresentable: "throw",
    override: ({ zodSchema, jsonSchema }) => {
      const origin = origins.get(zodSchema);
      if (origin === undefined) return;
      Object.assign(jsonSchema, z.globalRegistry.get(origin.from) ?? {}, origin.extra);
    },
  });
}

/**
 * The JSON Schema of an Input document for an input shape, with each Resource type as its wire schema plus an
 * `aclx-type` keyword. Throws on a schema JSON Schema cannot represent.
 */
export function inputJsonSchema(input: Shape): JsonSchema {
  const origins: Origins = new Map();
  return generate(z.strictObject(substitutedShape(input, "input", origins)), "input", origins);
}

/**
 * The JSON Schema of a value as the CLI prints it, with each Resource type as its File reference plus an
 * `aclx-type` keyword. Throws on a schema JSON Schema cannot represent.
 */
export function outputJsonSchema(schema: z.core.$ZodType): JsonSchema {
  const origins: Origins = new Map();
  return generate(substituted(schema, "output", origins), "output", origins);
}

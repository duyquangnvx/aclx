import { z } from "zod";

import { substitute } from "./lib/substitute.ts";

export type JsonSchema = z.core.JSONSchema.BaseSchema;

type Shape = Readonly<Record<string, z.core.$ZodType>>;

type Io = "input" | "output";

export const VENDOR_PREFIX = "aclx-";

const TYPE_VENDOR_NAME = `${VENDOR_PREFIX}type`;

type Origins = Map<z.core.$ZodType, { readonly from: z.core.$ZodType; readonly extra: JsonSchema }>;

function substituted(schema: z.core.$ZodType, io: Io, origins: Origins): z.core.$ZodType {
  return substitute(schema, {
    stand: (type, from) => {
      const side = io === "input" ? type.input?.wire : type.output?.reference;
      if (side === undefined) return from;
      const stand = z.core.util.clone(side);
      origins.set(stand, { from, extra: { [TYPE_VENDOR_NAME]: type.name } });
      return stand;
    },
    rebuilt: (to, from) => {
      origins.set(to, { from, extra: {} });
    },
  });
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
  const shape = Object.fromEntries(
    Object.entries(input).map(([key, field]) => [key, substituted(field, "input", origins)]),
  );
  return generate(z.strictObject(shape), "input", origins);
}

/**
 * The JSON Schema of a value as the CLI prints it, with each Resource type as its File reference plus an
 * `aclx-type` keyword. Throws on a schema JSON Schema cannot represent.
 */
export function outputJsonSchema(schema: z.core.$ZodType): JsonSchema {
  const origins: Origins = new Map();
  return generate(substituted(schema, "output", origins), "output", origins);
}

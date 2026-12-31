import type { z } from "zod";

import type { Path } from "../../schema/resolve.ts";
import { dereferenced } from "../../schema/wire.ts";

type Root = z.core.JSONSchema.BaseSchema;

type Schema = z.core.JSONSchema._JSONSchema;

function itemAt(schema: Root, index: number): Schema {
  if (schema.type !== "array" || !Number.isSafeInteger(index) || index < 0) return false;
  const { prefixItems, items } = schema;
  return prefixItems?.[index] ?? (Array.isArray(items) ? false : (items ?? true));
}

function propertyAt(schema: Root, key: string): Schema {
  if (schema.type !== "object") return false;
  const { properties = {}, additionalProperties = false } = schema;
  return Object.hasOwn(properties, key) ? (properties[key] ?? false) : additionalProperties;
}

function leads(declared: Schema, path: Path, root: Root): boolean {
  const schema = dereferenced(declared, root);
  if (typeof schema === "boolean") return schema;
  const [key, ...rest] = path;
  if (key === undefined) return true;
  const branches = schema.anyOf ?? schema.oneOf ?? schema.allOf;
  if (branches !== undefined) return branches.some((branch) => leads(branch, path, root));
  if (schema.type === undefined) return true;
  return leads(typeof key === "number" ? itemAt(schema, key) : propertyAt(schema, key), rest, root);
}

/** Whether a path names a place the input's JSON Schema declares, whatever the document holds there. */
export function leadsIntoInput(schema: Root, path: Path): boolean {
  return leads(schema, path, schema);
}

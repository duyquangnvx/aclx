import type { z } from "zod";

import type { Path } from "../../schema/resolve.ts";

type Root = z.core.JSONSchema.BaseSchema;

type Schema = z.core.JSONSchema._JSONSchema;

const ROOT_REFERENCE = "#";
const DEFINITION_PREFIX = "#/$defs/";

function referenced(reference: string, root: Root): Schema {
  if (reference === ROOT_REFERENCE) return root;
  const definition = root.$defs?.[reference.slice(DEFINITION_PREFIX.length)];
  if (definition === undefined) {
    throw new TypeError(`Expected ${reference} to name a definition of the input's JSON Schema`);
  }
  return definition;
}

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

function leads(schema: Schema, path: Path, root: Root): boolean {
  if (typeof schema === "boolean") return schema;
  const [key, ...rest] = path;
  if (key === undefined) return true;
  if (schema.$ref !== undefined) return leads(referenced(schema.$ref, root), path, root);
  const branches = schema.anyOf ?? schema.oneOf ?? schema.allOf;
  if (branches !== undefined) return branches.some((branch) => leads(branch, path, root));
  if (schema.type === undefined) return true;
  return leads(typeof key === "number" ? itemAt(schema, key) : propertyAt(schema, key), rest, root);
}

/** Whether a path names a place the input's JSON Schema declares, whatever the document holds there. */
export function leadsIntoInput(schema: Root, path: Path): boolean {
  return leads(schema, path, schema);
}

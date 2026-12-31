import type { z } from "zod";

type JsonSchema = z.core.JSONSchema._JSONSchema;

type Root = z.core.JSONSchema.BaseSchema;

export type Scalar = "string" | "number" | "boolean";

export type Wire =
  | { readonly kind: "scalar"; readonly scalar: Scalar }
  | { readonly kind: "array"; readonly scalar: Scalar }
  | { readonly kind: "json" };

const SCALAR_TYPES: Readonly<Record<string, Scalar>> = {
  string: "string",
  number: "number",
  integer: "number",
  boolean: "boolean",
};

const DEFINITION_PREFIX = "#/$defs/";

function definitionOf(reference: string, root: Root): JsonSchema | undefined {
  if (!reference.startsWith(DEFINITION_PREFIX)) return undefined;
  const token = reference.slice(DEFINITION_PREFIX.length);
  const name = token.replaceAll("~1", "/").replaceAll("~0", "~");
  return new Map(Object.entries(root.$defs ?? {})).get(name);
}

function followed(schema: JsonSchema, root: Root, above: readonly string[]): JsonSchema {
  if (typeof schema === "boolean" || schema.$ref === undefined) return schema;
  const { $ref, ...beside } = schema;
  const named = above.includes($ref) ? undefined : definitionOf($ref, root);
  if (named === undefined) return schema;
  const definition = followed(named, root, [...above, $ref]);
  return typeof definition === "boolean" ? definition : { ...definition, ...beside };
}

/** A part of the JSON Schema `root`, with the definition its `$ref` names in place of the reference; what stands beside the reference wins. A `$ref` that names no definition of `root` is one that the app wrote in `.meta()`, and stays. */
export function dereferenced(schema: JsonSchema, root: Root): JsonSchema {
  return followed(schema, root, []);
}

function isNull(schema: JsonSchema): boolean {
  return typeof schema === "object" && schema.type === "null";
}

function scalarOf(
  declared: JsonSchema,
  root: Root,
  above: readonly JsonSchema[] = [],
): Scalar | undefined {
  const schema = dereferenced(declared, root);
  if (typeof schema === "boolean" || above.includes(declared)) return undefined;
  if (schema.type !== undefined) {
    const types = [schema.type].flat().filter((type) => type !== "null");
    const [only] = types;
    return types.length === 1 && only !== undefined && Object.hasOwn(SCALAR_TYPES, only)
      ? SCALAR_TYPES[only]
      : undefined;
  }
  const branches = (schema.anyOf ?? schema.oneOf ?? []).filter((branch) => !isNull(branch));
  const scalars = new Set(branches.map((branch) => scalarOf(branch, root, [...above, declared])));
  const [only] = scalars;
  return branches.length > 0 && scalars.size === 1 ? only : undefined;
}

/** The wire type of one property of the Input document's JSON Schema `root` (`io: "input"`). */
export function wireOf(property: JsonSchema, root: Root): Wire {
  const scalar = scalarOf(property, root);
  if (scalar !== undefined) return { kind: "scalar", scalar };
  const schema = dereferenced(property, root);
  if (typeof schema === "object" && schema.type === "array" && !Array.isArray(schema.items)) {
    const item = schema.items === undefined ? undefined : scalarOf(schema.items, root);
    if (item !== undefined) return { kind: "array", scalar: item };
  }
  return { kind: "json" };
}

export type Converted<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

const BOOLEANS: ReadonlyMap<string, boolean> = new Map([
  ["true", true],
  ["false", false],
]);

function parseJson(text: string): Converted {
  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `Expected JSON text: ${detail}` };
  }
}

/** Converts text from outside, such as the value of a flag or a variable, to the wire value Zod then parses. */
export function convert(text: string, wire: Scalar): Converted<string | number | boolean>;
export function convert(text: string, wire: Scalar | "json"): Converted;
export function convert(text: string, wire: Scalar | "json"): Converted {
  switch (wire) {
    case "string":
      return { ok: true, value: text };
    case "number": {
      const value = Number(text);
      return text.trim() === "" || Number.isNaN(value)
        ? { ok: false, message: `Expected a number, got '${text}'` }
        : { ok: true, value };
    }
    case "boolean": {
      const value = BOOLEANS.get(text);
      return value === undefined
        ? { ok: false, message: `Expected true or false, got '${text}'` }
        : { ok: true, value };
    }
    case "json":
      return parseJson(text);
  }
}

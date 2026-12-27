import type { z } from "zod";

type JsonSchema = z.core.JSONSchema._JSONSchema;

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

function isNull(schema: JsonSchema): boolean {
  return typeof schema === "object" && schema.type === "null";
}

function scalarOf(schema: JsonSchema): Scalar | undefined {
  if (typeof schema === "boolean") return undefined;
  if (schema.type !== undefined) {
    const types = [schema.type].flat().filter((type) => type !== "null");
    const [only] = types;
    return types.length === 1 && only !== undefined && Object.hasOwn(SCALAR_TYPES, only)
      ? SCALAR_TYPES[only]
      : undefined;
  }
  const branches = (schema.anyOf ?? schema.oneOf ?? []).filter((branch) => !isNull(branch));
  const scalars = new Set(branches.map(scalarOf));
  const [only] = scalars;
  return branches.length > 0 && scalars.size === 1 ? only : undefined;
}

/** The wire type of one property of the Input document's JSON Schema (`io: "input"`). */
export function wireOf(schema: JsonSchema): Wire {
  const scalar = scalarOf(schema);
  if (scalar !== undefined) return { kind: "scalar", scalar };
  if (typeof schema === "object" && schema.type === "array" && !Array.isArray(schema.items)) {
    const item = schema.items === undefined ? undefined : scalarOf(schema.items);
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

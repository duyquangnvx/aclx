import { z } from "zod";

import { resourceTypeOf } from "./resource.ts";

export type ValuePath = readonly string[];

type Resolved =
  | { readonly ok: true; readonly path: ValuePath }
  | { readonly ok: false; readonly message: string };

type ReachedKind = "scalar" | "null" | "object" | "scalar or object" | "array" | "unknown";

type Reached = ReachedKind | { readonly missing: string };

const SEPARATOR = ".";

const SCALAR_TYPES: ReadonlySet<string> = new Set([
  "string",
  "number",
  "boolean",
  "enum",
  "literal",
  "date",
]);

function reachedByUnion(kinds: readonly ReachedKind[]): ReachedKind {
  const present = kinds.filter((kind) => kind !== "null");
  if (present.length === 0) return "null";
  if (present.includes("scalar") && present.includes("object")) return "scalar or object";
  return (
    present.find((kind) => kind === "scalar or object") ??
    present.find((kind) => kind !== "scalar") ??
    "scalar"
  );
}

function reach(schema: z.core.$ZodType, path: ValuePath, at: number): Reached {
  const reference = resourceTypeOf(schema)?.output?.reference;
  if (reference !== undefined) return reach(reference, path, at);
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodReadonly
  ) {
    return reach(schema.unwrap(), path, at);
  }
  if (schema instanceof z.ZodUnion) {
    const options: readonly z.core.$ZodType[] = schema.options;
    const reached = options.map((option) => reach(option, path, at));
    const found = reached.filter((each) => typeof each === "string");
    if (found.length === 0) return reached[0] ?? "unknown";
    return reachedByUnion(found);
  }
  const key = path[at];
  if (key === undefined) {
    if (schema instanceof z.ZodNull) return "null";
    // oxlint-disable-next-line no-underscore-dangle -- Zod 4 string formats such as z.email() are not ZodString instances; only `_zod.def.type` names their kind.
    if (SCALAR_TYPES.has(schema._zod.def.type)) return "scalar";
    if (schema instanceof z.ZodObject || schema instanceof z.ZodRecord) return "object";
    if (schema instanceof z.ZodArray) return "array";
    return "unknown";
  }
  if (schema instanceof z.ZodObject) {
    const shape: Readonly<Record<string, z.core.$ZodType | undefined>> = schema.shape;
    const field = Object.hasOwn(shape, key) ? shape[key] : undefined;
    if (field === undefined) return { missing: path.slice(0, at + 1).join(SEPARATOR) };
    return reach(field, path, at + 1);
  }
  if (schema instanceof z.ZodArray) return "array";
  return { missing: path.slice(0, at + 1).join(SEPARATOR) };
}

/** Checks a `--value` path against an output schema, as `data` is printed: a path must end at a scalar. */
export function resolveValuePath(schema: z.core.$ZodType, text: string): Resolved {
  const path = text.split(SEPARATOR);
  if (path.some((key) => key === "")) {
    return { ok: false, message: `--value expected keys joined by '.', got '${text}'` };
  }
  const reached = reach(schema, path, 0);
  if (typeof reached === "object") {
    return { ok: false, message: `--value: the output has no field '${reached.missing}'` };
  }
  switch (reached) {
    case "scalar":
    case "null":
      return { ok: true, path };
    case "object":
      return { ok: false, message: `--value: '${text}' is an object; name one of its fields` };
    case "scalar or object":
      return {
        ok: false,
        message: `--value: '${text}' may be a scalar or an object, so --value cannot print it; run without --value and read it from data`,
      };
    case "array":
      return { ok: false, message: `--value: '${text}' is or goes through an array` };
    case "unknown":
      return { ok: false, message: `--value: '${text}' is not declared as a scalar` };
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The text `--value` prints for `data` (already as JSON prints it), or `null` for a null or absent value. */
export function valueText(data: unknown, path: ValuePath): string | null {
  let value: unknown = data;
  for (const key of path) {
    if (!isRecord(value)) return null;
    value = value[key];
  }
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  throw new TypeError(`--value expected a scalar at '${path.join(SEPARATOR)}'`);
}

/** One leaf of `data` as the CLI prints it: its `--value` path (empty for a scalar `data`) and a readable type. */
export type ValueLeaf = { readonly path: ValuePath; readonly type: string };

type Found = { readonly path: ValuePath; readonly types: readonly string[] };

function scalarName(schema: z.core.$ZodType): string {
  if (schema instanceof z.ZodEnum) return schema.options.join("|");
  if (schema instanceof z.ZodLiteral) {
    return [...schema.values].map((value) => JSON.stringify(value)).join("|");
  }
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 string formats such as z.email() are not ZodString instances; only `_zod.def.type` names their kind.
  return schema._zod.def.type;
}

function leavesOf(schema: z.core.$ZodType, path: ValuePath): readonly Found[] {
  const reference = resourceTypeOf(schema)?.output?.reference;
  if (reference !== undefined) return leavesOf(reference, path);
  if (schema instanceof z.ZodNullable) {
    return leavesOf(schema.unwrap(), path).map((found) => ({
      path: found.path,
      types: [...found.types, "null"],
    }));
  }
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodReadonly
  ) {
    return leavesOf(schema.unwrap(), path);
  }
  if (schema instanceof z.ZodUnion) {
    const options: readonly z.core.$ZodType[] = schema.options;
    return options.flatMap((option) => leavesOf(option, path));
  }
  if (schema instanceof z.ZodObject) {
    const shape: Readonly<Record<string, z.core.$ZodType>> = schema.shape;
    return Object.entries(shape).flatMap(([key, field]) => leavesOf(field, [...path, key]));
  }
  if (schema instanceof z.ZodArray) return [{ path, types: ["array"] }];
  if (schema instanceof z.ZodRecord) return [{ path, types: ["object"] }];
  return [{ path, types: [scalarName(schema)] }];
}

/** Every leaf path of `data` for an output schema, in declaration order; a path reached by several union options lists each type once. */
export function valueLeaves(schema: z.core.$ZodType): readonly ValueLeaf[] {
  const merged = new Map<string, { path: ValuePath; types: Set<string> }>();
  for (const found of leavesOf(schema, [])) {
    const key = found.path.join(SEPARATOR);
    const entry = merged.get(key) ?? { path: found.path, types: new Set<string>() };
    for (const type of found.types) entry.types.add(type);
    merged.set(key, entry);
  }
  return [...merged.values()].map(({ path, types }) => ({ path, type: [...types].join(" or ") }));
}

import { z } from "zod";

import { holdsAnywhere } from "./lib/holds.ts";
import { resourceTypeOf } from "./resource.ts";

export type ValuePath = readonly string[];

type Resolved =
  | { readonly ok: true; readonly path: ValuePath }
  | { readonly ok: false; readonly message: string };

type ReachedKind = "scalar" | "null" | "object" | "array" | "inside array" | "unknown";

type Reached = readonly ReachedKind[] | { readonly missing: string };

const SEPARATOR = ".";

const SCALAR_TYPES: ReadonlySet<string> = new Set([
  "string",
  "number",
  "boolean",
  "enum",
  "literal",
  "date",
  "template_literal",
  "success",
]);

function wrapped(schema: z.core.$ZodType): z.core.$ZodType | undefined {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodExactOptional ||
    schema instanceof z.ZodNonOptional ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodPrefault ||
    schema instanceof z.ZodCatch ||
    schema instanceof z.ZodReadonly
  ) {
    return schema.unwrap();
  }
  // oxlint-disable-next-line no-underscore-dangle -- `unwrap()` of a lazy schema calls its getter each time, which may build a new schema; only `_zod.innerType` keeps the first one.
  if (schema instanceof z.ZodLazy) return schema._zod.innerType;
  return schema instanceof z.ZodPipe ? schema.out : undefined;
}

function isScalar(reached: Reached): boolean {
  return !("missing" in reached) && reached.every((kind) => kind === "scalar" || kind === "null");
}

function anyOf(reached: readonly Reached[]): Reached {
  const kinds = reached.flatMap((each) => ("missing" in each ? [] : each));
  return kinds.length === 0 ? (reached[0] ?? ["unknown"]) : kinds;
}

function reach(schema: z.core.$ZodType, path: ValuePath, at: number): Reached {
  const reference = resourceTypeOf(schema)?.output?.reference;
  if (reference !== undefined) return reach(reference, path, at);
  const inner = schema instanceof z.ZodNullable ? schema.unwrap() : wrapped(schema);
  if (inner !== undefined) return reach(inner, path, at);
  if (schema instanceof z.ZodUnion) {
    const options: readonly z.core.$ZodType[] = schema.options;
    return anyOf(options.map((option) => reach(option, path, at)));
  }
  if (schema instanceof z.ZodIntersection) {
    const sides = [reach(schema.def.left, path, at), reach(schema.def.right, path, at)];
    return sides.find(isScalar) ?? anyOf(sides);
  }
  const key = path[at];
  if (key === undefined) {
    if (schema instanceof z.ZodNull) return ["null"];
    // oxlint-disable-next-line no-underscore-dangle -- Zod 4 string formats such as z.email() are not ZodString instances; only `_zod.def.type` names their kind.
    if (SCALAR_TYPES.has(schema._zod.def.type)) return ["scalar"];
    if (schema instanceof z.ZodObject || schema instanceof z.ZodRecord) return ["object"];
    if (schema instanceof z.ZodArray) return ["array"];
    return ["unknown"];
  }
  if (schema instanceof z.ZodObject) {
    const shape: Readonly<Record<string, z.core.$ZodType | undefined>> = schema.shape;
    const field = Object.hasOwn(shape, key) ? shape[key] : undefined;
    if (field === undefined) return { missing: path.slice(0, at + 1).join(SEPARATOR) };
    return reach(field, path, at + 1);
  }
  if (schema instanceof z.ZodArray) return ["inside array"];
  return { missing: path.slice(0, at + 1).join(SEPARATOR) };
}

/** Checks a `--value` path against an output schema, as `data` is printed: a path must end at a scalar. */
export function resolveValuePath(schema: z.core.$ZodType, text: string): Resolved {
  const path = text.split(SEPARATOR);
  if (path.some((key) => key === "")) {
    return { ok: false, message: `--value expected keys joined by '.', got '${text}'` };
  }
  const reached = reach(schema, path, 0);
  if ("missing" in reached) {
    return { ok: false, message: `--value: the output has no field '${reached.missing}'` };
  }
  const refused = reached.find((kind) => kind !== "scalar" && kind !== "null");
  if (refused === undefined) return { ok: true, path };
  const shapes = [
    reached.includes("object") ? "an object" : null,
    reached.includes("array") ? "an array" : null,
  ].filter((shape) => shape !== null);
  if (reached.includes("scalar") && shapes.length > 0) {
    return {
      ok: false,
      message: `--value: '${text}' may be ${["a scalar", ...shapes].join(" or ")}, so --value cannot print it; run without --value and read it from data`,
    };
  }
  switch (refused) {
    case "object":
      return { ok: false, message: `--value: '${text}' is an object; name one of its fields` };
    case "array":
    case "inside array":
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

/** One leaf of `data` as the CLI prints it: its path (empty for a scalar `data`), a readable type and whether `--value` takes the path. */
export type ValueLeaf = {
  readonly path: ValuePath;
  readonly type: string;
  readonly printable: boolean;
};

type Found = { readonly path: ValuePath; readonly types: readonly string[] };

function scalarName(schema: z.core.$ZodType): string {
  if (schema instanceof z.ZodTemplateLiteral) return "string";
  if (schema instanceof z.ZodSuccess) return "boolean";
  if (schema instanceof z.ZodEnum) return schema.options.join("|");
  if (schema instanceof z.ZodLiteral) {
    return [...schema.values].map((value) => JSON.stringify(value)).join("|");
  }
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 string formats such as z.email() are not ZodString instances; only `_zod.def.type` names their kind.
  return schema._zod.def.type;
}

function leavesOf(
  schema: z.core.$ZodType,
  path: ValuePath,
  above: readonly z.core.$ZodType[] = [],
): readonly Found[] {
  const reference = resourceTypeOf(schema)?.output?.reference;
  if (reference !== undefined) return leavesOf(reference, path, above);
  if (schema instanceof z.ZodNullable) {
    return leavesOf(schema.unwrap(), path, above).map((found) => ({
      path: found.path,
      types: [...found.types, "null"],
    }));
  }
  const inner = wrapped(schema);
  if (inner !== undefined) return leavesOf(inner, path, above);
  if (schema instanceof z.ZodIntersection) {
    const { left, right } = schema.def;
    const known = (side: z.core.$ZodType, other: z.core.$ZodType): readonly Found[] =>
      leavesOf(side, path, above).filter(
        (found) =>
          isScalar(reach(side, found.path, path.length)) ||
          !isScalar(reach(other, found.path, path.length)),
      );
    return [...known(left, right), ...known(right, left)];
  }
  if (schema instanceof z.ZodUnion) {
    const options: readonly z.core.$ZodType[] = schema.options;
    return options.flatMap((option) => leavesOf(option, path, above));
  }
  if (schema instanceof z.ZodObject) {
    if (above.some((outer) => holdsAnywhere(schema, (part) => part === outer))) {
      return [{ path, types: ["object"] }];
    }
    const shape: Readonly<Record<string, z.core.$ZodType>> = schema.shape;
    return Object.entries(shape).flatMap(([key, field]) =>
      leavesOf(field, [...path, key], [...above, schema]),
    );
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
  return [...merged].map(([text, { path, types }]) => ({
    path,
    type: [...types].join(" or "),
    printable: resolveValuePath(schema, text).ok,
  }));
}

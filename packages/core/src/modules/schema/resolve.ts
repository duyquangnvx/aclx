import { z } from "zod";

import { type DefinedType, type ResolveIo, resourceTypeOf } from "./lib/define-type.ts";
import { holdsResourceType } from "./lib/holds.ts";
import { type OpenIo, openWire, STDIN } from "./lib/open.ts";

export type Path = readonly (string | number)[];

type InputType = NonNullable<DefinedType["input"]>;

class Unresolved {
  readonly wire: string;
  readonly type: InputType;

  constructor(wire: string, type: InputType) {
    this.wire = wire;
    this.type = type;
  }
}

type Shape = Readonly<Record<string, z.core.$ZodType>>;

const wireSchemas = new WeakMap<z.core.$ZodType, z.core.$ZodType>();

function unwrapped(schema: z.core.$ZodType): z.core.$ZodType {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return unwrapped(schema.unwrap());
  }
  return schema;
}

/** Whether a `-` given in argv to a field of this schema claims stdin: the field is a Resource type, or an array of them. */
export function claimsStdin(schema: z.core.$ZodType): boolean {
  const inner = unwrapped(schema);
  const element = inner instanceof z.ZodArray ? unwrapped(inner.element) : inner;
  return resourceTypeOf(element)?.input !== undefined;
}

function wireOf(schema: z.core.$ZodType): z.core.$ZodType {
  const known = wireSchemas.get(schema);
  if (known !== undefined) return known;
  const wire = derive(schema);
  wireSchemas.set(schema, wire);
  return wire;
}

function derive(schema: z.core.$ZodType): z.core.$ZodType {
  if (!holdsResourceType(schema)) return schema;
  const type = resourceTypeOf(schema);
  if (type !== undefined) {
    const { input } = type;
    if (input === undefined) return schema;
    return z.pipe(
      input.wire,
      z.transform((wire: string) => new Unresolved(wire, input)),
    );
  }
  if (schema instanceof z.ZodOptional) return z.optional(wireOf(schema.unwrap()));
  if (schema instanceof z.ZodNullable) return z.nullable(wireOf(schema.unwrap()));
  if (schema instanceof z.ZodArray) {
    // oxlint-disable-next-line no-underscore-dangle -- Zod 4 rebuilds a schema from its definition only through `_zod`.
    return schema.clone({ ...schema._zod.def, element: wireOf(schema.element) });
  }
  if (schema instanceof z.ZodObject) {
    const shape: Shape = schema.shape;
    // oxlint-disable-next-line no-underscore-dangle -- Zod 4 rebuilds a schema from its definition only through `_zod`.
    return schema.clone({ ...schema._zod.def, shape: wireShapeOf(shape) });
  }
  if (schema instanceof z.ZodUnion) {
    const options: readonly z.core.$ZodType[] = schema.options;
    // oxlint-disable-next-line no-underscore-dangle -- Zod 4 rebuilds a schema from its definition only through `_zod`.
    return schema.clone({ ...schema._zod.def, options: options.map(wireOf) });
  }
  return schema;
}

/** The input shape as the pure parse sees it: each Resource type takes its wire value, a path or `-`, and resolves later. */
export function wireShapeOf(shape: Shape): Record<string, z.core.$ZodType> {
  return Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, wireOf(schema)]));
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

type Found = { readonly path: Path; readonly unresolved: Unresolved };

function findUnresolved(value: unknown, path: Path, found: Found[]): void {
  if (value instanceof Unresolved) found.push({ path, unresolved: value });
  else if (Array.isArray(value)) {
    value.forEach((item: unknown, index) => {
      findUnresolved(item, [...path, index], found);
    });
  } else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) findUnresolved(item, [...path, key], found);
  }
}

/** The paths of the parsed input whose Resource type reads stdin. */
export function stdinClaimsIn(parsed: unknown): readonly Path[] {
  const found: Found[] = [];
  findUnresolved(parsed, [], found);
  return found.filter(({ unresolved }) => unresolved.wire === STDIN).map(({ path }) => path);
}

function replaced(value: unknown, sources: ReadonlyMap<Unresolved, unknown>): unknown {
  if (value instanceof Unresolved) return sources.get(value);
  if (Array.isArray(value)) return value.map((item: unknown) => replaced(item, sources));
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaced(item, sources)]),
    );
  }
  return value;
}

type Unresolvable = { readonly path: Path; readonly message: string };

export type Resolved =
  | { readonly ok: true; readonly input: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly failures: readonly Unresolvable[] };

/** Resolves every Resource type in the parsed input into its Source, one at a time, collecting every failure with its path. */
export async function resolveInput(
  parsed: Readonly<Record<string, unknown>>,
  io: OpenIo,
): Promise<Resolved> {
  const found: Found[] = [];
  findUnresolved(parsed, [], found);
  const resolveIo: ResolveIo = { open: async (wire) => openWire(wire, io) };
  const sources = new Map<Unresolved, unknown>();
  const failures: Unresolvable[] = [];
  for (const { path, unresolved } of found) {
    const resolution = await unresolved.type.resolve(unresolved.wire, resolveIo);
    if (resolution.ok) sources.set(unresolved, resolution.source);
    else failures.push({ path, message: resolution.message });
  }
  if (failures.length > 0) return { ok: false, failures };
  return {
    ok: true,
    input: Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key, replaced(value, sources)]),
    ),
  };
}

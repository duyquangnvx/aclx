import { z } from "zod";

import { type DefinedType, type ResolveIo, resourceTypeOf } from "./lib/define-type.ts";
import { markersIn, type Path } from "./lib/markers.ts";
import { type OpenIo, openWire, STDIN } from "./lib/open.ts";
import { substitute } from "./lib/substitute.ts";

export type { Path } from "./lib/markers.ts";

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
  const wire = substitute(schema, {
    stand: ({ input }, from) =>
      input === undefined
        ? from
        : z.pipe(
            input.wire,
            z.transform((given: string) => new Unresolved(given, input)),
          ),
  });
  wireSchemas.set(schema, wire);
  return wire;
}

/** The input shape as the pure parse sees it: each Resource type takes its wire value, a path or `-`, and resolves later. */
export function wireShapeOf(shape: Shape): Record<string, z.core.$ZodType> {
  return Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, wireOf(schema)]));
}

/** The paths of the parsed input whose Resource type reads stdin. */
export function stdinClaimsIn(parsed: unknown): readonly Path[] {
  return markersIn(parsed, Unresolved)
    .places.filter(({ marker }) => marker.wire === STDIN)
    .map(({ path }) => path);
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
  const { places, filled } = markersIn(parsed, Unresolved);
  const resolveIo: ResolveIo = { open: async (wire) => openWire(wire, io) };
  const sources = new Map<Unresolved, unknown>();
  const failures: Unresolvable[] = [];
  for (const { path, marker } of places) {
    const resolution = await marker.type.resolve(marker.wire, resolveIo);
    if (resolution.ok) sources.set(marker, resolution.source);
    else failures.push({ path, message: resolution.message });
  }
  if (failures.length > 0) return { ok: false, failures };
  return {
    ok: true,
    input: Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key, filled(value, sources)]),
    ),
  };
}

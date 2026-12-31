export type Path = readonly (string | number)[];

type MarkerClass<M> = abstract new (...args: never[]) => M;

export type Place<M> = { readonly path: Path; readonly marker: M };

export type Marked<M> = {
  readonly places: readonly Place<M>[];
  /** Any part of the parsed value with `values` in place of its markers. */
  readonly filled: (part: unknown, values: ReadonlyMap<M, unknown>) => unknown;
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Finds the markers that a parse left in place of its Resource types, in the order of the parsed value. */
export function markersIn<M extends object>(parsed: unknown, kind: MarkerClass<M>): Marked<M> {
  const places: Place<M>[] = [];
  const seen = new Set<unknown>();
  const holders = new Set<unknown>();

  const find = (value: unknown, path: Path): boolean => {
    if (value instanceof kind) {
      places.push({ path, marker: value });
      return true;
    }
    if (seen.has(value)) return false;
    const parts: readonly (readonly [string | number, unknown])[] = Array.isArray(value)
      ? value.map((item: unknown, index) => [index, item])
      : isRecord(value)
        ? Object.entries(value)
        : [];
    if (parts.length === 0) return false;
    seen.add(value);
    const held = parts.map(([key, part]) => find(part, [...path, key])).includes(true);
    if (held) holders.add(value);
    return held;
  };

  const filled = (part: unknown, values: ReadonlyMap<M, unknown>): unknown => {
    if (part instanceof kind) return values.get(part);
    if (!holders.has(part)) return part;
    if (Array.isArray(part)) return part.map((item: unknown) => filled(item, values));
    if (!isRecord(part)) return part;
    return Object.fromEntries(
      Object.entries(part).map(([key, item]) => [key, filled(item, values)]),
    );
  };

  find(parsed, []);
  return { places, filled };
}

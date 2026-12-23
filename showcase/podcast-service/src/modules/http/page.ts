import { z } from "zod";

import type { Checked } from "./input.ts";
import { problem } from "./reply.ts";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** The query parameters of every list, to spread into the schema of one. */
export const pageParameters = {
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  cursor: z.string().optional(),
};

export interface PageRequest {
  readonly limit: number;
  readonly cursor?: string | undefined;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

/**
 * The page of the items that match, after the cursor. `all` includes the items that do not match, so
 * a cursor still holds when its item stops matching between two pages.
 */
export function pageOf<T extends { readonly id: string }>(
  all: readonly T[],
  matches: (item: T) => boolean,
  { limit, cursor }: PageRequest,
): Checked<Page<T>> {
  const last = all.findIndex((item) => item.id === cursor);
  if (cursor !== undefined && last === -1) {
    return { ok: false, reply: problem(400, "The cursor is not one this list returned.") };
  }
  const rest = all.slice(last + 1).filter(matches);
  const items = rest.slice(0, limit);
  const nextCursor = rest.length > limit ? (items.at(-1)?.id ?? null) : null;
  return { ok: true, value: { items, nextCursor } };
}

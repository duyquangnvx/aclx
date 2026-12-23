import type { Checked } from "../http/input.ts";
import { problem } from "../http/reply.ts";

/** Finds an account's own item, and refuses another account's with 403 and an unknown ID with 404. */
export function findOwn<T extends { readonly id: string }>(
  itemsByToken: ReadonlyMap<string, readonly T[]>,
  token: string,
  id: string,
  noun: "Show" | "Episode",
): Checked<T> {
  const own = itemsByToken.get(token)?.find((item) => item.id === id);
  if (own !== undefined) return { ok: true, value: own };
  const exists = [...itemsByToken.values()].flat().some((other) => other.id === id);
  return {
    ok: false,
    reply: exists
      ? problem(403, `The ${noun} ${id} belongs to another account.`)
      : problem(404, `No ${noun} has the ID ${id}.`),
  };
}

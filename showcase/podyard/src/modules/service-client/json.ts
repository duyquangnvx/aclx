import { z } from "zod";

import type { RequestBody } from "./service-client.ts";

/** A request body that holds a value as JSON. */
export function jsonBody(value: unknown): RequestBody {
  return { type: "application/json", content: JSON.stringify(value) };
}

/** Reads a reply that holds JSON, and throws when it does not match the schema. */
export function jsonReply<T>(schema: z.ZodType<T>): (body: Uint8Array) => T {
  return (body) => schema.parse(JSON.parse(new TextDecoder().decode(body)));
}

/** Reads a reply that holds one page of a list. */
export function pageReply<T>(
  item: z.ZodType<T>,
): (body: Uint8Array) => { readonly items: readonly T[]; readonly nextCursor: string | null } {
  return jsonReply(z.object({ items: z.array(item), nextCursor: z.string().nullable() }));
}

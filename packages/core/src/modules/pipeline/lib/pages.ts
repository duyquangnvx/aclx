import type { Listing } from "../../binding/binding.ts";
import type { LoadedCommand } from "../../definition/define.ts";
import type { CollectionMeta } from "../../envelope/envelope.ts";
import { isFailed, type JudgedFlag, type ReturnedFailure } from "../../envelope/fail.ts";
import { type CollectionSpec, Page, projector } from "../../schema/collection.ts";

type Args = Parameters<LoadedCommand["run"]>[0];

export type Listed = {
  readonly spec: CollectionSpec;
  readonly listing: Listing;
  readonly args: Args;
};

export type Keep = (items: readonly unknown[]) => Promise<void>;

type Walk = Listed & {
  readonly call: (args: Args) => Promise<unknown>;
  readonly keep: Keep;
};

export type Walked =
  | { readonly ok: true; readonly meta: CollectionMeta }
  | {
      readonly ok: false;
      readonly kind: "failed";
      readonly failed: ReturnedFailure;
      readonly flags: readonly JudgedFlag[];
    }
  | { readonly ok: false; readonly kind: "thrown" | "broken"; readonly thrown: unknown };

function broken(thrown: unknown): Walked {
  return { ok: false, kind: "broken", thrown };
}

/** Calls the handler for each page the listing asks for, hands each page's projected items to `keep`, and stops at the first problem: `thrown` by the handler, `failed` as it declared, or `broken` when the page or `keep` breaks the Collection's rules. */
export async function walkPages({ spec, listing, args, call, keep }: Walk): Promise<Walked> {
  const { fields, paging } = listing;
  const project = projector(spec, fields);
  let count = 0;
  const seen = new Set<string>(paging?.cursor === undefined ? [] : [paging.cursor]);
  let cursor = paging?.cursor;
  for (;;) {
    const pageArgs =
      paging === undefined ? args : { ...args, paging: { limit: paging.limit, cursor } };
    let returned: unknown;
    try {
      returned = await call(pageArgs);
    } catch (thrown) {
      return { ok: false, kind: "thrown", thrown };
    }
    if (isFailed(returned)) {
      const given = cursor !== undefined && cursor === paging?.cursor;
      return { ok: false, kind: "failed", failed: returned, flags: given ? ["cursor"] : [] };
    }
    if (!(returned instanceof Page)) {
      return broken(new TypeError("A Collection handler must return page(items, …)"));
    }
    if (paging === undefined && returned.nextCursor !== null) {
      return broken(new TypeError("An unpaged Collection's page cannot have a nextCursor"));
    }
    if (paging !== undefined && returned.items.length > paging.limit) {
      return broken(
        new RangeError(
          `The handler returned ${String(returned.items.length)} items, over the limit of ${String(paging.limit)}`,
        ),
      );
    }
    const items: unknown[] = [];
    for (const item of returned.items) {
      const parsed = project(item);
      if (!parsed.success) return broken(parsed.error);
      items.push(parsed.data);
    }
    try {
      await keep(items);
    } catch (thrown) {
      return broken(thrown);
    }
    count += items.length;
    const { nextCursor, total } = returned;
    const meta = { count, nextCursor, ...(total === undefined ? {} : { total }), fields };
    if (paging?.all !== true || nextCursor === null) return { ok: true, meta };
    if (seen.has(nextCursor)) {
      return broken(
        new Error(`--all: the handler returned the cursor '${nextCursor}' a second time`),
      );
    }
    seen.add(nextCursor);
    cursor = nextCursor;
  }
}

export function jsonLines(items: readonly unknown[]): Uint8Array {
  return new TextEncoder().encode(items.map((item) => `${JSON.stringify(item)}\n`).join(""));
}

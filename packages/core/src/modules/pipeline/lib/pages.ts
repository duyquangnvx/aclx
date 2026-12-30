import type { Listing } from "../../binding/binding.ts";
import type { LoadedCommand } from "../../definition/define.ts";
import type { CollectionMeta } from "../../envelope/envelope.ts";
import type { JudgedFlag } from "../../envelope/fail.ts";
import { type CollectionSpec, Page, projector } from "../../schema/collection.ts";
import type { Handled } from "./handler.ts";
import type { Settled, Stopped } from "./settled.ts";

type Args = Parameters<LoadedCommand["run"]>[0];

export type Listed = {
  readonly spec: CollectionSpec;
  readonly listing: Listing;
  readonly args: Args;
};

export type Keep = (items: readonly unknown[]) => Promise<void>;

type Walk = Listed & {
  readonly stop: () => Stopped | null;
  readonly call: (args: Args, flags: readonly JudgedFlag[]) => Promise<Handled>;
  readonly keep: Keep;
};

export type Walked =
  | { readonly kind: "walked"; readonly meta: CollectionMeta }
  | { readonly kind: "settled"; readonly settled: Settled }
  | { readonly kind: "broken"; readonly thrown: unknown };

function broken(thrown: unknown): Walked {
  return { kind: "broken", thrown };
}

/** Calls the handler for each page the listing asks for, hands each page's projected items to `keep`, and stops at the first problem: `settled` when `stop` ends the Run before a page is asked for or `call` ends it with one, and `broken` when the page or `keep` breaks the Collection's rules. */
export async function walkPages(walk: Walk): Promise<Walked> {
  const { spec, listing, args, stop, call, keep } = walk;
  const { fields, paging } = listing;
  const project = projector(spec, fields);
  let count = 0;
  const seen = new Set<string>(paging?.cursor === undefined ? [] : [paging.cursor]);
  let cursor = paging?.cursor;
  for (;;) {
    const stopped = stop();
    if (stopped !== null) return { kind: "settled", settled: stopped };
    const pageArgs =
      paging === undefined ? args : { ...args, paging: { limit: paging.limit, cursor } };
    const given = cursor !== undefined && cursor === paging?.cursor;
    const handled = await call(pageArgs, given ? ["cursor"] : []);
    if (!handled.ok) return { kind: "settled", settled: handled.settled };
    const { returned } = handled;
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
    if (paging?.all !== true || nextCursor === null) return { kind: "walked", meta };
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

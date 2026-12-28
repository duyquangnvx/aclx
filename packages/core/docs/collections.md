---
title: Return a list
description: Return a Collection that callers narrow with --fields and read page by page, and stay under the size limit.
---

# Return a list

Declare the output as `collection(item)` and return `page(items)`. The caller can then pick fields, and page through the list when you allow it.

```ts
// src/commands/order/list.ts
import { collection, defineCommand, fail, page } from "@aclx/core";
import { z } from "zod";

import { orderSchema } from "../../shop.js";

export const input = {
  customer: z.string().optional().describe("Keep only the orders of this customer"),
};

export default defineCommand({
  description: "List orders, newest first",
  input,
  output: collection(orderSchema, {
    fields: { default: ["id", "total"] },
    pagination: { defaultLimit: 20, maxLimit: 100 },
  }),
  execution: { effect: "read" },
  run: async ({ input: { customer }, paging: { limit, cursor }, deps: { shop } }) => {
    const orders = await shop.orders({ customer, limit, after: cursor });
    if (orders === null) {
      return fail("INVALID_INPUT", {
        issues: [{ flag: "cursor", message: "Expected the nextCursor of an earlier page" }],
      });
    }
    return page(orders.items, { nextCursor: orders.next, total: orders.count });
  },
});
```

```text
$ shop order list --limit 2
{"ok":true,"data":[{"id":"order_9","total":120},{"id":"order_8","total":35.5}],"meta":{"runId":"...","durationMs":31,"warnings":[],"count":2,"nextCursor":"order_8","total":9,"fields":["id","total"]}}
```

The options are typed in [collection.d.ts](../dist/modules/schema/collection.d.ts).

## Pages

With `pagination`, the caller gets `--limit`, `--cursor` and `--all`, and `run` gets `paging: { limit, cursor }`:

- `limit` is a number the framework has checked against `maxLimit`. Return at most that many items; more is `INTERNAL`.
- `cursor` is `undefined` for the first page. After that it is a `nextCursor` you returned, or whatever the caller typed. Refuse one you do not know with the issue `{ flag: "cursor", message }` above.
- `nextCursor` is `null` or left out on the last page.

**`--all` calls `run` once for each page**, with the same `limit` and each `nextCursor` in turn, until there is none. The Dependencies are built once for all of them. The caller gets a single Envelope with every item. When one page fails, the whole Run fails with that failure and the caller gets no items. The same holds when the Run [is stopped](runs.md#after-a-run-is-stopped) before the last page. With `--output -` nothing is sent before the last page has arrived. Do not write a loop or an `--all` of your own.

Without `pagination`, `run` gets no `paging`, and `page(items)` holds the whole list.

### A next page in a header

For a service that names the next page in a header, give [the HTTP client](http.md#a-request) a function as the `reply`:

```ts
// src/products.ts
import type { HttpClient, HttpResult } from "@aclx/core/http";
import { z } from "zod";

const namesSchema = z.array(z.string());

export interface NamePage {
  readonly names: readonly string[];
  readonly link: string | null;
}

export async function productNames(
  service: HttpClient,
  cursor: string | undefined,
): Promise<HttpResult<NamePage>> {
  return service.read({
    path: ["products", "names"],
    query: { cursor, limit: 100 },
    reply: (body, headers) => ({
      names: namesSchema.parse(JSON.parse(new TextDecoder().decode(body))),
      link: headers.get("link"),
    }),
  });
}
```

## Fields

`--fields id,status` picks top-level fields of the item. `fields.default` lists those the caller gets without it, or all of them when you leave it out. `--value` does not work with a list, not even for one item. Return whole items: the framework drops the rest, then checks what is left. `run` also receives `fields`, in case your source can send less.

A Collection must be the whole output, not a field in an object, and only a `read` command may have pages.

## The size limit

An Envelope on stdout holds at most 16 KiB, the **Output budget**, because agents read it into their context. A larger result is never cut. The Run fails with `OUTPUT_LIMIT_EXCEEDED`, and `details.envelope.path` names a file with the whole Envelope.

This is the limit `--all` meets first. Choose small `fields.default` and `defaultLimit` values, and let callers use `--output <path>`, which writes the items to a file as one JSON object per line and has no limit. `outputBudget` in `defineCli` changes the limit, in bytes.

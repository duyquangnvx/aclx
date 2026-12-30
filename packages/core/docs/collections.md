---
title: Return a list
description: Return a Collection that callers narrow with --fields and read page by page, and stay under the size limit.
---

# Return a list

Declare the output as `collection(item)` and return `page(items)`. The caller can then pick fields, and page through the list when you allow it.

```ts
// src/commands/order/list.ts
import { collection, defineCommand, fail, page } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { orderSchema } from "../../order.js";

export const input = {
  customer: z.string().optional().describe("Keep only the orders of this customer"),
};

const pageSchema = z.object({
  items: z.array(orderSchema),
  next: z.string().nullable(),
  count: z.number(),
});

export default defineCommand({
  description: "List orders, newest first",
  input,
  output: collection(orderSchema, {
    fields: { default: ["id", "total"] },
    pagination: { defaultLimit: 20, maxLimit: 100 },
  }),
  execution: { effect: "read" },
  errors: HTTP_ERRORS,
  run: async ({ input: { customer }, paging: { limit, cursor }, deps: { service } }) => {
    const orders = await service.read({
      path: ["orders"],
      query: { customer, limit, after: cursor },
      reply: pageSchema,
      refusals: [400],
    });
    if (orders.ok) {
      const { items, next, count } = orders.value;
      return page(items, { nextCursor: next, total: count });
    }
    if (orders.reason !== "refused") return httpFail(orders);
    return fail("INVALID_INPUT", {
      issues: [{ flag: "cursor", message: "Expected the nextCursor of an earlier page" }],
    });
  },
});
```

```text
$ shop order list --limit 2
{"ok":true,"data":[{"id":"order_9","total":120},{"id":"order_8","total":35.5}],"meta":{"runId":"...","durationMs":31,"warnings":[],"count":2,"nextCursor":"order_8","total":9,"fields":["id","total"]}}
```

A Collection is the whole output, never a field in an object, and only a `read` command may have pages.

## Pages

With `pagination`, the caller gets `--limit`, `--cursor` and `--all`, and `run` gets `paging: { limit, cursor }`:

- **`limit`** is already checked against `maxLimit`. Return at most that many items; more is `INTERNAL`.
- **`cursor`** is `undefined` for the first page. After that it is whatever the caller typed, so refuse one you do not know, as above. That is an issue only of a call that got a `cursor`; without one it is `INTERNAL`.
- **`nextCursor`** is `null` or left out on the last page.

**`--all` calls `run` once for each page** and joins them in one Envelope, so write no loop of your own. When one page fails, the whole Run fails with that failure.

Without `pagination`, `page(items)` holds the whole list.

## Fields

`--fields id,total` picks top-level fields of the item. `fields.default` lists those the caller gets without it, or all of them when you leave it out. Return whole items: the framework drops the rest. `run` also receives `fields`, in case your source can send less.

## The size limit

A page has to fit [the Output budget](commands.md#output), so choose small `fields.default` and `defaultLimit` values. A caller of a long list uses `--all --output <path>`, which writes one JSON object per line and has no limit. Without `--all` the file holds one page.

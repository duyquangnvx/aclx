---
title: Give handlers an API client
description: Wire the CLI together, build the objects your handlers work through, such as an API client, from its Settings and its sign-in, and register their type.
---

# Give handlers an API client

The **Dependencies** are what your handlers work through: an API client or a database. One factory builds them for each Run from the CLI's [Settings](settings.md) and [sign-in](signing-in.md), and `plan` and `run` receive them as `deps`.

```ts
// src/deps.ts
import type { SignedInView } from "@aclx/core";

import { createService } from "./service.js";
import type { settings } from "./settings.js";
import { createShop } from "./shop.js";

export default function createDeps(view: SignedInView<typeof settings>) {
  const {
    settings: { url, timeoutMs },
    token,
    signal,
  } = view;
  return {
    service: createService(view),
    shop: createShop({ url, token, timeoutMs, signal }),
  };
}

export type AppDeps = Awaited<ReturnType<typeof createDeps>>;
```

```ts
// src/cli.ts
import { defineCli, defineGroup } from "@aclx/core";

import { product } from "./commands/product/group.js";
import type { AppDeps } from "./deps.js";
import { settings } from "./settings.js";

export const cli = defineCli({
  name: "shop",
  settings,
  auth: {
    server: "url",
    methods: ["browser", "device", "token"],
    load: async () => import("./auth.js"),
  },
  commands: {
    coupon: defineGroup({
      description: "Manage coupons",
      commands: { purge: async () => import("./commands/coupon/purge.js") },
    }),
    order: defineGroup({
      description: "Place, read and export orders, and pay money back",
      commands: {
        create: async () => import("./commands/order/create.js"),
        export: async () => import("./commands/order/export.js"),
        "export-status": async () => import("./commands/order/export-status.js"),
        get: async () => import("./commands/order/get.js"),
        invoice: async () => import("./commands/order/invoice.js"),
        list: async () => import("./commands/order/list.js"),
        refund: async () => import("./commands/order/refund.js"),
      },
    }),
    product,
  },
  deps: { load: async () => import("./deps.js") },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}
```

`service` is [the HTTP client of the framework](http.md), and `shop` is [a client of your own](#a-client-of-your-own). A CLI needs only one of them.

Without `auth` the parameter is a `HostView<typeof settings>`, and without `settings` a `HostView`. `Register['deps']` gives every handler the type of `deps`. It is global, so keep one CLI in a package.

## The factory

It runs once in each Run that reaches a handler, with `--dry-run` too, and not for `--help`, for wrong input or without `--yes`. Besides `settings`, `token` and `signal`, it gets `env`, `cwd`, `warn`, and `dirs`, the folders for the CLI's own configuration and cache. Create a folder of `dirs` before you write to it, and never delete `dirs.config` or a file in it that is not yours: the framework keeps the Profiles and the sign-ins there.

- It may be `async`. When it throws, the Run ends with `INTERNAL`.
- It may return `fail()` with a code that the CLI lists beside `load`, as in `deps: { errors: ["USER_ACTION_REQUIRED"], load }`.
- When the object it returns has a `[Symbol.asyncDispose]` method, the framework awaits it after the handler.
- Read the environment here and not in a handler, since a [test](testing.md) passes an environment of its own.

## A client of your own

For an HTTP service, use [the HTTP client of the framework](http.md). For a database, an SDK or a request that it does not send, write a client that returns what each reply means, so that a handler can choose [the Error code and the `outcome`](failures.md#outcome). The examples in these docs use this one:

```ts
// src/shop.ts
import type { Readable } from "node:stream";

import { z } from "zod";

export const orderIdSchema = z
  .string()
  .regex(/^order_\d+$/u, "Expected an ID that `shop order list` returned");

export const productIdSchema = z
  .string()
  .regex(/^product_\d+$/u, "Expected an ID such as product_1");

export const orderSchema = z.object({ id: z.string(), total: z.number(), customer: z.string() });

export const exportSchema = z.object({ id: z.string(), state: z.enum(["running", "ready"]) });

export type Order = z.infer<typeof orderSchema>;

export type Export = z.infer<typeof exportSchema>;

export type Refund =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: "no-order" | "no-reply" }
  | { readonly ok: false; readonly reason: "too-much"; readonly left: number };

export interface NewProduct {
  readonly name: string;
  readonly unitPrice: number;
  readonly tag: readonly string[];
  readonly hidden: boolean;
  readonly description?: string | undefined;
}

export interface OrderQuery {
  readonly customer: string | undefined;
  readonly limit: number;
  readonly after: string | undefined;
}

export interface OrderPage {
  readonly items: readonly Order[];
  readonly next: string | null;
  readonly count: number;
}

export interface Shop {
  order(id: string): Promise<Order | null>;
  orders(query: OrderQuery): Promise<OrderPage | null>;
  refund(id: string, amount: number, key: string | undefined): Promise<Refund>;
  invoice(id: string): Promise<Readable | null>;
  addProduct(product: NewProduct): Promise<string>;
  expiredCoupons(campaign: string): Promise<string[] | null>;
  removeCoupons(codes: readonly string[]): Promise<void>;
  startExport(): Promise<Export>;
  exportStatus(id: string): Promise<Export | null>;
}

export interface ShopOptions {
  readonly url: string;
  readonly token: () => Promise<string>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export declare function createShop(options: ShopOptions): Shop;
```

A handler then does no more than choose what to report:

```ts
// src/commands/order/get.ts
import { defineCommand, fail } from "@aclx/core";

import { orderIdSchema, orderSchema } from "../../shop.js";

export const input = { id: orderIdSchema.describe("The order's ID") };

export default defineCommand({
  description: "Read one order",
  input,
  output: orderSchema,
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: ["NOT_FOUND"],
  run: async ({ input: { id }, deps: { shop } }) =>
    (await shop.order(id)) ?? fail("NOT_FOUND", { message: `No order has the ID ${id}` }),
});
```

### Stop requests with `signal`

`signal` is aborted when [the Run is stopped](runs.md#stop-a-run-with---timeout-or-ctrlc). Give it to your client once, beside a limit for each request, and no handler has to pass it on. [The HTTP client](http.md#the-client) takes it as an option.

- **A request that was cut off** may still have reached the service, so return it as a lost reply like any other. The framework says why it was cut off, and [keeps what the handler says about the change](failures.md#a-write-that-was-cut-off).
- **When `signal` is aborted before the request**, the request never leaves. Check `signal.aborted` first and return a reason of its own, so that a handler can report `not_applied`.

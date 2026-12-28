---
title: Give handlers an API client
description: Build the objects your handlers work through, such as an API client, from the CLI's settings and its sign-in, and register their type.
---

# Give handlers an API client

The **Dependencies** are what your handlers work through: an API client or a database. One factory builds them for each Run, and `plan` and `run` receive them as `deps`. What it builds them from, such as the address of a service, are the CLI's [Settings](settings.md), which it receives checked and typed. When the service needs an account, the factory also gets [`token()`](signing-in.md).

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
      description: "Read and export orders, and pay money back",
      commands: {
        export: async () => import("./commands/order/export.js"),
        "export-status": async () => import("./commands/order/export-status.js"),
        "export-wait": async () => import("./commands/order/export-wait.js"),
        get: async () => import("./commands/order/get.js"),
        invoice: async () => import("./commands/order/invoice.js"),
        list: async () => import("./commands/order/list.js"),
        refund: async () => import("./commands/order/refund.js"),
        total: async () => import("./commands/order/total.js"),
      },
    }),
    product,
    status: async () => import("./commands/status.js"),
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

`service` is [the HTTP client of the framework](http.md), for the requests that only read. `shop` is [code of your own](#the-client).

Without `auth` the parameter is a `HostView<typeof settings>`, and without `settings` a `HostView`. `Register['deps']` gives every handler the type of `deps`, without the failures the factory may return. The types are in [deps.d.ts](../dist/modules/definition/deps.d.ts).

## When the factory runs

It runs once in each Run that reaches a handler, with `--dry-run` too. It does not run for `--help` and the other flags that describe the CLI, for invalid input or when `--yes` is missing. So those work without any configuration. It does not run either when [a Setting is missing or wrong](settings.md#when-a-setting-is-missing-or-wrong), or without [a sign-in](signing-in.md).

- It may return `fail()` with a code that the CLI lists beside `load`, as in `deps: { errors: ["USER_ACTION_REQUIRED"], load }`. The Run ends with that code and the `outcome` `not_started`. Every command may report these codes, and a handler may return them too.
- It may be `async`. When it throws, the Run ends with `INTERNAL`.
- When the object it returns has a `[Symbol.asyncDispose]` method, the framework awaits it after the handler. When the Run was stopped, it waits [500 ms at most](runs.md#after-a-run-is-stopped), and it leaves out the disposal while a handler is still running.

Besides `settings`, `token`, `env` and [`signal`](#stop-requests-with-signal), the factory gets `cwd`, `warn`, and `dirs`, the folders for the CLI's own configuration and cache. `dirs` holds paths only, so create the folder before you write to it. The framework keeps the Profiles and the sign-ins in `profiles`, `projects`, `sign-ins`, `waiting-sign-ins` and `sign-in-turns` in the configuration folder. Read the environment here and not in a handler: a [test](testing.md) passes an environment of its own.

## The client

For a service that is not reached by HTTP, or a request that [the HTTP client](http.md) does not send, the client is code of your own, and the framework does not see its requests. Let it return what each reply means, so that a handler can choose [the Error code and the `outcome`](failures.md#outcome). The examples in these docs use this one, whose body depends on the service:

```ts
// src/shop.ts
import type { Readable } from "node:stream";

import { z } from "zod";

export const orderIdSchema = z
  .string()
  .regex(/^order_\d+$/u, "Expected an ID that `shop order list` returned");

export const orderSchema = z.object({
  id: z.string(),
  total: z.number(),
  customer: z.string(),
  placedAt: z.iso.datetime(),
});

export const exportSchema = z.object({
  id: z.string(),
  state: z.enum(["running", "ready"]),
});

export type Export = z.infer<typeof exportSchema>;

export type Order = z.infer<typeof orderSchema>;

export type Refund =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: "no-order" | "no-reply" }
  | { readonly ok: false; readonly reason: "too-much"; readonly left: number }
  | { readonly ok: false; readonly reason: "too-many-requests"; readonly retryAfterMs: number };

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
  total(from: string, to: string): Promise<number>;
  refund(id: string, amount: number, key: string | undefined): Promise<Refund>;
  invoice(id: string): Promise<Readable | null>;
  addProduct(product: NewProduct): Promise<string>;
  setPhoto(product: string, photo: Uint8Array, mimeType: string): Promise<boolean>;
  expiredCoupons(campaign: string): Promise<string[] | null>;
  removeCoupons(codes: readonly string[]): Promise<void>;
  startExport(): Promise<Export>;
  exportStatus(id: string): Promise<Export | null>;
  isOpen(): Promise<boolean>;
}

export interface ShopOptions {
  readonly url: string;
  readonly token: () => Promise<string>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export declare function createShop(options: ShopOptions): Shop;
```

## Stop requests with `signal`

`signal` is aborted when the caller's [`--timeout`](runs.md#limit-a-run-with---timeout) runs out, on [Ctrl+C or SIGTERM](runs.md#ctrlc-and-sigterm), and whenever else [the Run is stopped](runs.md#after-a-run-is-stopped). The factory gets the same one as `plan` and `run`, so give it to the client once and no handler has to pass it on. The client passes it to each request, beside a limit of its own:

```ts
// src/exchange.ts
export type Exchange =
  | { readonly ok: true; readonly response: Response }
  | { readonly ok: false; readonly reason: "no-reply"; readonly cause: unknown };

export interface Sending {
  readonly token: () => Promise<string>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export async function post(url: URL, body: string, sending: Sending): Promise<Exchange> {
  const headers = { authorization: `Bearer ${await sending.token()}` };
  const signal = AbortSignal.any([sending.signal, AbortSignal.timeout(sending.timeoutMs)]);
  try {
    return { ok: true, response: await fetch(url, { method: "POST", headers, body, signal }) };
  } catch (cause) {
    return { ok: false, reason: "no-reply", cause };
  }
}
```

A request that was cut off may still have reached the service, so it is a lost reply like any other. The client need not tell why it was: the framework reports `DEADLINE_EXCEEDED` when the caller's limit ran out and `CANCELLED` after Ctrl+C, and [keeps what the handler says about the change](failures.md#a-write-that-was-cut-off).

When `signal` is aborted before the request, the request never leaves. A client that wants its handlers to report `not_applied` then checks `signal.aborted` first and returns a reason of its own.

## One CLI in a program

`Register` is global. Once `Register['deps']` is declared, every `defineCli` in the same TypeScript program needs a factory, a second CLI in a script or a test included. Keep one CLI in a package. A test that needs other Dependencies passes them to [`testCli`](testing.md#replace-the-dependencies).

---
title: Write a command
description: Declare the input, flags, effect, dry run, secrets and output of a command, and put commands in groups.
---

# Write a command

A command is a module that default-exports `defineCommand({ ... })` and exports its `input`.

```ts
// src/commands/order/create.ts
import { defineCommand, next } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { orderSchema } from "../../order.js";

export const input = {
  product: z
    .string()
    .regex(/^product_\d+$/u, "Expected an ID such as product_1")
    .describe("The product's ID"),
  customer: z.string().min(1).describe("Who orders"),
  quantity: z.number().int().min(1).default(1).describe("How many"),
  tag: z.array(z.string()).default([]).describe("A word to find the order by"),
  gift: z.boolean().default(false).describe("Leave the price out of the parcel"),
  note: z.string().optional().describe("What the shop should know"),
};

export default defineCommand({
  description: "Place an order for a customer",
  input,
  output: orderSchema,
  execution: { effect: "write", idempotency: "none" },
  cli: { positional: ["product"], alias: { quantity: "q" }, file: ["note"] },
  errors: HTTP_ERRORS,
  examples: [
    {
      description: "Order two chairs as a gift",
      input: { product: "product_1", customer: "Ana", quantity: 2, gift: true },
    },
  ],
  run: async ({ input: order, deps: { service } }) => {
    const placed = await service.write({
      method: "POST",
      path: ["orders"],
      body: order,
      reply: orderSchema,
    });
    if (placed.ok) return placed.value;
    return httpFail(placed, { command: next("order list", { customer: order.customer }) });
  },
});
```

```text
$ shop order create product_1 --customer Ana --quantity 2 --gift
{"ok":true,"data":{"id":"order_7","customer":"Ana","total":99},"meta":{...}}
```

`deps` holds what [the CLI's factory](connect.md#the-factory) built, here [the HTTP client](http.md). `--help` shows what the framework made of the declaration.

## Input

`input` is an object of zod schemas, not a `z.object`. Each key becomes one flag, in kebab case. The framework converts the text to the type that the schema expects, so use `z.number()` and `z.boolean()`, not `z.coerce`.

| Schema                                          | On the command line                           |
| ----------------------------------------------- | --------------------------------------------- |
| `unitPrice: z.number()`                         | `--unit-price 49.5`                           |
| `gift: z.boolean()`                             | `--gift`, `--no-gift` or `--gift=false`       |
| `tag: z.array(z.string())`                      | `--tag garden --tag wood`                     |
| `size: z.object({ ... })`, or a list of objects | `--size '{"width":40}'`, as JSON text         |
| `t.file()`, `t.image()`                         | `--photo chair.png`; see [files.md](files.md) |

- **`.describe()`** is what `--help` and `--schema` say about the field.
- **`cli.positional`** lists the keys passed without a flag, in order. Only the last may be a list.
- **`cli.alias`** gives a key a one-letter flag, such as `-q`.
- **`cli.file`** gives a text field a second flag that reads the text from a file or stdin: `--note-file note.md`. Use it for long text.
- **`--input <path|->`** works on every command and reads the whole input as a JSON object with the same keys.

**Put every rule in the schema that it can express**, such as `.regex()` with a message for the form of an ID. A wrong value is then `INVALID_INPUT` before your code runs. `--schema` shows a `.regex()` or `.max()` to the caller, but not a `.refine()`. For what only your code can judge, [return the issue](failures.md#wrong-input).

The framework adds flags of its own, such as `--limit` for [a list](collections.md) and `--dry-run` for [a plan](#preview-with-plan). A key with the name of one is a type error.

## Execution

`execution` declares the most a command may do, whatever its input. The framework derives flags, `--help` and the advice in a failure from it.

- **`effect`** is `read` when it changes nothing, and `write` when it creates or changes something. It is `destructive` when it removes something that cannot be restored, or replaces a value that the caller could not have read before and put back. A new password is therefore `destructive` when nobody can read the old one.
- **`idempotency`**, for a `write` or `destructive` command, says whether the caller may repeat the call: `natural` when that is always safe, `keyed` when it is with the same key, `none` when the caller has to look first.
- **`confirm`** says whether the call needs `--yes`. It is `true` for `destructive` and `false` for `write` unless you set it, such as for a message that cannot be taken back. Make it a function, such as `(input) => input.amount > 100`, only when some inputs need `--yes` and others do not.

A `keyed` command takes `--idempotency-key <key>`, and `plan` and `run` receive it as `idempotencyKey`, which is `undefined` without the flag. A key is 1 to 255 visible ASCII characters. The framework does not remember keys, so [pass it to the service](http.md#a-request-that-changes-something).

## Preview with `plan`

A `write` or `destructive` command with a `plan` accepts `--dry-run`, which returns the plan and does not call `run`. Declare the plan's shape as `planOutput`.

```ts
// src/commands/coupon/purge.ts
import { defineCommand, fail } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

export const input = {
  campaign: z.string().min(1).describe("The campaign whose expired coupons to remove"),
};

const codesSchema = z.object({ codes: z.array(z.string()) });

export default defineCommand({
  description: "Remove the expired coupons of a campaign for good",
  input,
  output: codesSchema,
  planOutput: codesSchema,
  execution: { effect: "destructive", idempotency: "natural" },
  cli: { positional: ["campaign"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  plan: async ({ input: { campaign }, deps: { service } }) => {
    const expired = await service.read({
      path: ["campaigns", campaign, "expired-coupons"],
      reply: codesSchema,
      refusals: [404],
    });
    if (expired.ok) return expired.value;
    if (expired.reason !== "refused") return httpFail(expired);
    return fail("NOT_FOUND", { message: `No campaign is called ${campaign}` });
  },
  run: async ({ input: { campaign }, plan: { codes }, deps: { service } }) => {
    const removed = await service.write({
      method: "DELETE",
      path: ["campaigns", campaign, "expired-coupons"],
      body: { codes },
      reply: codesSchema,
    });
    return removed.ok ? removed.value : httpFail(removed);
  },
});
```

```text
$ shop coupon purge summer --dry-run
{"ok":true,"plan":{"codes":["SUN10","SEA20"]},"meta":{...}}
```

Without `--dry-run`, `plan` runs first too, and `run` receives what it returned. A `plan` changes nothing.

## Secrets

A value on the command line is visible to other processes and stays in the transcript of the agent that typed it. List a field that holds a secret in `cli: { secret: ["apiKey"] }`. It then has the flag `--api-key-file <path|->` and no other, and `--api-key <value>` is `INVALID_INPUT`. The framework removes one line ending at the end of the file.

- Only a text field can be a secret, and not one that is in `positional`, `alias` or `file` too.
- `***` stands in place of the value in the message of an issue and in what `--debug` prints.
- **What your own code writes is not covered:** the `data` it returns, the message of a `fail()`, a `warn()`. Keep the value out of those, and out of the messages of the field's own schema: say what is expected, not what was given.
- `next()` cannot suggest a command that needs a secret. The Envelope then has a warning in its place.
- In an Example, give the field a made-up value. `--help` shows a file in its place.

## Output

`output` is a zod schema. The framework checks what `run` returns against it and writes the parsed value as `data`, without the keys that the schema does not name. A result that does not match is a bug, so it is `INTERNAL`.

Return a list as [a Collection](collections.md), bytes as [a file](files.md), and a result whose work goes on [with `pending`](long-work.md).

**An Envelope on stdout holds at most 16 KiB**, the **Output budget**, because agents read it into their context. A larger one is never cut: the Run fails with `OUTPUT_LIMIT_EXCEEDED`, which names a file with the whole Envelope. `outputBudget` in `defineCli` changes the limit, in bytes.

**Your code writes to neither stdout nor stderr.** To tell the caller something beside the result, call `warn(message)`, an argument of `plan` and `run`. It adds to `meta.warnings`.

## Examples

An Example holds the `input` of one call. `--help` shows it as a command line, and [`checkCli`](testing.md#check-the-whole-cli) checks that it is valid. Its description need not mention `--yes`, `--dry-run` or repeats, which `--help` states on the line `Execution:`.

## Groups

`defineGroup` puts commands under one word. Names are in lower case with `-` between words. Each command is a function that imports its module, so a call loads only the command it runs. `--help` and `--schema` load modules without a Run, so do no work at the top level of one.

```ts
// src/commands/order/group.ts
import { defineGroup } from "@aclx/core";

export const order = defineGroup({
  description: "Place, read and export orders, and pay money back",
  commands: {
    create: async () => import("./create.js"),
    export: async () => import("./export.js"),
    "export-status": async () => import("./export-status.js"),
    get: async () => import("./get.js"),
    invoice: async () => import("./invoice.js"),
    list: async () => import("./list.js"),
    refund: async () => import("./refund.js"),
    sales: async () => import("./sales.js"),
  },
});
```

`defineCli({ name: "shop", commands: { order } })` makes these `shop order create`, `shop order get` and so on.

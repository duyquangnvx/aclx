---
title: Declare a command
description: Turn an input schema into flags and arguments, say what the command may change, preview it with a plan, keep a secret off the command line, and group commands.
---

# Declare a command

A command is a module that default-exports `defineCommand({ ... })` and exports its `input`.

```ts
// src/commands/product/add.ts
import { defineCommand } from "@aclx/core";
import { z } from "zod";

export const input = {
  name: z.string().min(1).describe("The name shown in the shop"),
  unitPrice: z.number().positive().describe("The price of one, in euros"),
  tag: z.array(z.string()).default([]).describe("A word to find it by"),
  hidden: z.boolean().default(false).describe("Keep it out of the shop for now"),
  description: z.string().optional().describe("The text on its page"),
};

export default defineCommand({
  description: "Add a product to the shop",
  input,
  output: z.object({ id: z.string() }),
  execution: { effect: "write", idempotency: "none" },
  cli: { positional: ["name"], alias: { tag: "t" }, file: ["description"] },
  examples: [
    {
      description: "Add a product and keep it hidden",
      input: { name: "Garden chair", unitPrice: 49.5, tag: ["garden"], hidden: true },
    },
  ],
  run: async ({ input: product, deps: { shop } }) => ({ id: await shop.addProduct(product) }),
});
```

```text
$ shop product add 'Garden chair' --unit-price 49.5 --tag garden --hidden
{"ok":true,"data":{"id":"product_7"},"meta":{...}}
```

`deps` holds [the CLI's Dependencies](dependencies.md). Run the command with `--help` to see what the framework made of the declaration.

## Input

`input` is an object of zod schemas, not a `z.object`. Each key becomes one flag, in kebab case. The framework converts the text to the type that the schema expects, so use `z.number()` and `z.boolean()`, not `z.coerce`.

| Schema                                          | On the command line                           |
| ----------------------------------------------- | --------------------------------------------- |
| `unitPrice: z.number()`                         | `--unit-price 49.5`                           |
| `hidden: z.boolean()`                           | `--hidden`, `--no-hidden` or `--hidden=false` |
| `tag: z.array(z.string())`                      | `--tag garden --tag wood`                     |
| `size: z.object({ ... })`, or a list of objects | `--size '{"width":40}'`, as JSON text         |
| `t.file()`, `t.image()`                         | `--photo chair.png`; see [files.md](files.md) |

- **`.describe()`** is what `--help` and `--schema` say about the field.
- **`cli.positional`** lists the keys passed without a flag, in order. Only the last may be a list.
- **`cli.alias`** gives a key a one-letter flag, such as `-t`.
- **`cli.file`** gives a text field a second flag that reads the text from a file or stdin: `--description-file notes.md`. Use it for long text.
- **`--input <path|->`** works on every command and reads the whole input as a JSON object with the same keys.

**Put every rule in the schema that it can express**, such as `.regex()` with a message for the form of an ID. A wrong value is then `INVALID_INPUT` before your code runs. `--schema` shows a `.regex()` or `.max()` to the caller, but not a `.refine()`. For what only your code can judge, see [Invalid input](failures.md#invalid-input).

The framework adds flags of its own, such as `--limit` for [a list](collections.md) and `--dry-run` for [a plan](#preview-with-plan). A key with the name of one is a type error.

## Execution

`execution` declares the most a command may do, whatever its input. The framework derives flags, `--help` and the advice in a failure from it.

- **`effect`** is `read` when it changes nothing, and `write` when it creates or changes something. It is `destructive` when it removes something that cannot be restored, or replaces a value that the caller could not have read before and put back. A new password is therefore `destructive` when nobody can read the old one.
- **`idempotency`**, for a `write` or `destructive` command, says whether the caller may repeat the call: `natural` when that is always safe, `keyed` when it is with the same key, `none` when the caller has to look first.
- **`confirm`** says whether the call needs `--yes`. It is `true` for `destructive` and `false` for `write` unless you set it, such as for a message that cannot be taken back. Make it a function, such as `(input) => input.amount > 100`, only when some inputs need `--yes` and others do not.

A `keyed` command takes `--idempotency-key <key>`, and `plan` and `run` receive it as `idempotencyKey`, which is `undefined` without the flag. A key is 1 to 255 visible ASCII characters. The framework does not remember keys, so pass it to a service that does, such as with [`write`](http.md#a-request-that-changes-something).

## Preview with `plan`

A `write` or `destructive` command with a `plan` accepts `--dry-run`, which returns the plan and does not call `run`. Declare the plan's shape as `planOutput`.

```ts
// src/commands/coupon/purge.ts
import { defineCommand, fail } from "@aclx/core";
import { z } from "zod";

export const input = {
  campaign: z.string().min(1).describe("The campaign whose expired coupons to remove"),
};

export default defineCommand({
  description: "Remove the expired coupons of a campaign for good",
  input,
  output: z.object({ removed: z.array(z.string()) }),
  planOutput: z.object({ codes: z.array(z.string()).describe("The coupons to remove") }),
  execution: { effect: "destructive", idempotency: "natural" },
  cli: { positional: ["campaign"] },
  errors: ["NOT_FOUND"],
  plan: async ({ input: { campaign }, deps: { shop } }) => {
    const codes = await shop.expiredCoupons(campaign);
    if (codes === null) {
      return fail("NOT_FOUND", { message: `No campaign is called ${campaign}` });
    }
    return { codes };
  },
  run: async ({ plan, deps: { shop } }) => {
    await shop.removeCoupons(plan.codes);
    return { removed: plan.codes };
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

Return a list as [a Collection](collections.md), bytes as [a file](files.md), and a result whose work goes on [with `pending`](runs.md#when-the-work-goes-on-after-the-run).

## Examples

An Example holds the `input` of one call. `--help` shows it as a command line, and [`checkCli`](testing.md#check-the-whole-cli) checks that it is valid. Its description need not mention `--yes`, `--dry-run` or repeats, which `--help` states on the line `Execution:`.

## Groups

`defineGroup` puts commands under one word. Names are in lower case with `-` between words. Each command is a function that imports its module, so a call loads only the command it runs.

```ts
// src/commands/product/group.ts
import { defineGroup } from "@aclx/core";

export const product = defineGroup({
  description: "Add products, read them and replace their manuals",
  commands: {
    add: async () => import("./add.js"),
    get: async () => import("./get.js"),
    manual: async () => import("./manual.js"),
  },
});
```

`defineCli({ name: "shop", commands: { product } })` makes these `shop product add`, `shop product get` and `shop product manual`. The whole CLI of these examples is in [dependencies.md](dependencies.md).

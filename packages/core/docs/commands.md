---
title: Declare a command
description: Turn an input schema into flags and arguments, keep a secret off the command line, describe the command for --help, and group commands.
---

# Declare a command

A command is a module that default-exports `defineCommand({ ... })` and exports its `input`. The options are typed in [define.d.ts](../dist/modules/definition/define.d.ts).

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

`shop product add --help` prints:

```text
Add a product to the shop

Usage: shop product add <name> [options]

Arguments:
  <name>  string; The name shown in the shop

Options:
  --unit-price <number>   The price of one, in euros; required; above 0
  -t, --tag <string>...   A word to find it by; default: []; repeat for more
  --hidden                Keep it out of the shop for now; default: false; --no-hidden to turn off
  --description <string>  The text on its page; or --description-file <path|->

Execution: write, idempotency none

Examples:
  # Add a product and keep it hidden
  shop product add --unit-price 49.5 --tag garden --hidden 'Garden chair'

Returns (paths for --value):
  id  string

Full contract: shop product add --schema
```

`deps` comes from [the CLI's Dependencies](dependencies.md). What `run` may return and when it is called is in [What happens in a Run](runs.md).

## Input

`input` is an object of zod schemas, not a `z.object`. Each key becomes one flag, in kebab case. The framework converts the text to the type the schema expects before zod parses it, so use `z.number()` and `z.boolean()`, not `z.coerce`.

| Schema                                          | On the command line                                             |
| ----------------------------------------------- | --------------------------------------------------------------- |
| `unitPrice: z.number()`                         | `--unit-price 49.5`                                             |
| `hidden: z.boolean()`                           | `--hidden`, `--no-hidden` or `--hidden=false`                   |
| `tag: z.array(z.string())`                      | `--tag garden --tag wood`                                       |
| `size: z.object({ ... })`, or a list of objects | `--size '{"width":40}'`, as JSON text                           |
| `t.file()`, `t.image()`                         | `--photo chair.png`, or `-` for stdin; see [files.md](files.md) |

- **`cli.positional`** lists the keys passed without a flag, in order. They are not flags then. Required ones come first, and only the last may be a list.
- **`cli.alias`** gives a key a one-letter flag, such as `-t`.
- **`cli.file`** gives a text field a second flag that reads the text from a file or stdin: `--description-file notes.md`. Use it for long text.
- **`cli.secret`** gives a text field that form alone, so its value never stands on the command line; see [Secrets](#secrets).
- **`.describe()`** is what `--help` and `--schema` say about the field.
- **`--input <path|->`** works on every command. It reads the whole input as a JSON object with the same keys.

A key that becomes a flag may not use a name the framework keeps: `help`, `schema`, `context`, `version`, `input`, `output`, `value`, `fields`, `format`, `limit`, `cursor`, `all`, `timeout`, `profile`, `yes`, `dryRun`, `idempotencyKey`, `verbose`, `debug`, or one that gives a flag starting with `no-`. A command gets `--limit`, `--dry-run` and the like from [a list](collections.md), [a `plan`](runs.md#preview-with-plan) or [its Execution](runs.md#execution), and you never declare those yourself.

## Secrets

A value on the command line is visible to other processes, stays in the shell's history and lands in the transcript of the agent that typed it. List a field that holds a secret under `cli.secret`:

```ts
// src/commands/key/fingerprint.ts
import { createHash } from "node:crypto";

import { defineCommand } from "@aclx/core";
import { z } from "zod";

const FINGERPRINT_LENGTH = 16;

export const input = {
  apiKey: z.string().min(20).describe("The API key to compare"),
};

export default defineCommand({
  description: "Give the fingerprint of an API key, to compare with the one in the shop's settings",
  input,
  output: z.object({ fingerprint: z.string() }),
  execution: { effect: "read" },
  cli: { secret: ["apiKey"] },
  run: ({ input: { apiKey } }) => ({
    fingerprint: createHash("sha256").update(apiKey).digest("hex").slice(0, FINGERPRINT_LENGTH),
  }),
});
```

The field has the flag `--api-key-file <path|->` and no other, and `--help` and `--schema` show only that one. The Input document takes the value under `apiKey`. `--api-key <value>` fails with `INVALID_INPUT` and names the flag to use. One line ending at the end of the file is removed, since `echo` and editors add one, and everything else is kept.

`cli.secret` takes text fields only, and not one that is also in `cli.positional`, `cli.alias` or `cli.file`.

Tell the caller to pass a path, or a pipe from a secret manager:

```sh
shop key fingerprint --api-key-file ~/.secrets/shop-key
pass show shop/api-key | shop key fingerprint --api-key-file -
```

A heredoc keeps the value from other processes, but the agent has to type it, so it still lands in the agent's transcript. So does an Input document that the agent writes.

The framework repeats the value in nothing it writes:

- In the message of an issue, your schema's own checks and `fail("INVALID_INPUT")` included, and in an error that `--debug` prints, `***` stands in its place. The framework looks for the value as the caller gave it and as your schema returns it when that is text, and not for an encoded or cut form of it.
- A command suggested with [`next()`](failures.md#recovery) is dropped with a `NEXT_FAILED` warning when it would need a value for a field of `cli.secret`, or when its input holds the value.

**Keep the value out of the messages of its own schema**, and out of an error that the schema throws. Say what is expected, as in `{ error: "Expected 32 letters and digits" }`, and not what was given. When one step of the schema changes the value, such as a `.toLowerCase()`, and a later one refuses it, the framework never sees the text in between, so no `***` replaces it.

**What your own code writes is not covered:** the `data` it returns, the message of any other `fail()`, a `warn()`, and what it prints or logs. Keep the secret out of those yourself.

An Example gives such a field a made-up value. `--help` shows a file in its place, such as `--api-key-file api-key.txt`, and the leaf's `--schema` holds the Example's `input` as you wrote it.

## Output

`output` is a zod schema. The framework checks what `run` returns against it and writes the parsed value as `data`, without the keys the schema does not name. A result that does not match is a bug, so it is `INTERNAL`.

A schema may refer to itself, in `output` and in `input`, for a tree of plain data:

```ts
// src/category.ts
import { z } from "zod";

export const Category = z.object({
  name: z.string(),
  get children() {
    return z.array(Category);
  },
});
```

`z.json()` takes any JSON value. A schema that refers to itself may not hold `t.file()` or `t.image()`: `defineCommand` throws. In any other schema, keep them at most 8 levels deep, because the types do not find them below that.

`run` and `plan` may write a literal in place, such as `{ state: "open" }` for a `z.enum`. Only an `async` one whose whole output is a literal needs `"open" as const`.

Return a list the caller may narrow or page through as [a Collection](collections.md), and bytes as [a file](files.md). When the work is not finished yet, return the result [with `pending`](runs.md#when-the-work-goes-on-after-the-run).

## Examples

An Example holds `input` alone, as an agent would pass it. `--help` shows it as a command line, and [`checkCli`](testing.md#check-the-whole-cli) checks that the input is valid.

An Example does not show `--yes`, `--dry-run` or `--idempotency-key`. Neither its description nor the command's needs to mention them, or say whether a repeat is safe: `--help` does so on the line `Execution:`.

## Groups

`defineGroup` puts commands under one word. Commands and groups are named in lower case with `-` between words. Each command is a function that imports its module, so a call loads only the command it runs.

```ts
// src/commands/product/group.ts
import { defineGroup } from "@aclx/core";

export const product = defineGroup({
  description: "Add products, read and change them",
  commands: {
    add: async () => import("./add.js"),
    get: async () => import("./get.js"),
    photo: async () => import("./photo.js"),
  },
});
```

`defineCli({ name: "shop", commands: { product } })` makes these `shop product add`, `shop product get` and `shop product photo`. The whole CLI of these examples is in [dependencies.md](dependencies.md).

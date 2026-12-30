---
title: Test a CLI
description: Run commands in process with testCli and Dependencies of your own, or against a server, and check the whole CLI with checkCli.
---

# Test a CLI

`@aclx/core/testing` works in any test runner. `testCli` runs a command through all the steps of [a Run](runs.md), without a process, and returns what the caller would see.

```ts
// src/refund.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import type { SignedInView } from "@aclx/core";
import { assertFail, assertOk, testCli } from "@aclx/core/testing";

import { cli } from "./cli.js";
import createDeps from "./deps.js";
import type { settings } from "./settings.js";
import type { Refund } from "./shop.js";

const env = { SHOP_URL: "https://shop.example.com", SHOP_TOKEN: "test-token" };

const refundAnswers = (refund: Refund) => (view: SignedInView<typeof settings>) => {
  const deps = createDeps(view);
  return { ...deps, shop: { ...deps.shop, refund: async () => refund } };
};

test("pays an order back", async () => {
  await using shop = testCli(cli, { env, deps: refundAnswers({ ok: true, value: "refund_1" }) });

  const result = await shop.run(
    "order refund",
    { id: "order_7", amount: 20 },
    { flags: { yes: true } },
  );

  assertOk(result);
  assert.deepEqual(result.envelope.data, { refundId: "refund_1" });
});

test("tells the caller to look at the order when no reply came", async () => {
  await using shop = testCli(cli, { env, deps: refundAnswers({ ok: false, reason: "no-reply" }) });

  const result = await shop.run(["order", "refund", "order_7", "--amount", "20", "--yes"]);

  assertFail(result, "UNAVAILABLE");
  assert.equal(result.envelope.error.outcome, "unknown");
  assert.equal(result.envelope.error.recovery.command, "shop order get order_7");
  assert.equal(result.exitCode, 4);
});
```

- **`run("order refund", input, options)`** takes the input as the command declares it, and types the input and the result. Framework flags go in `options.flags`, as `yes`, `dryRun`, `timeout` and `profile`.
- **`run(["order", "refund", ...], options)`** takes the arguments as a shell passes them. Use it to test wrong input.

Both return `envelope`, `exitCode`, `stdout`, `stderr` and `artifacts`. When your code threw, `thrown` holds the error.

A Run gets nothing from the real environment: `env` and `stdin` are empty, and the working and home directories are fresh ones, removed at the end of `await using`. Set what a test needs for the client or for one Run; see `RunOptions` in [test-cli.d.ts](../dist/modules/testing/test-cli.d.ts). The [Settings](settings.md) and [the sign-in](signing-in.md#test-with-a-token) are checked as in the real CLI, so give `env` a variable for each required one.

- **`deps`** takes the place of [the factory](dependencies.md) and has its type. Leave it out to test the factory itself.
- **`now`** sets the clock of the framework only. `Date.now()` in your code gives the real time.
- **`flags.timeout`** runs on real time. Let your fake client wait for `view.signal`, and choose a time long enough to reach it on a slow machine.
- **`interrupts`** stands in for Ctrl+C. The framework calls it with a function that interrupts the Run when you call it with `"SIGINT"` or `"SIGTERM"`.
- **A handler that prints to stdout** fails here with `INTERNAL`. The real CLI does not check this, and its caller could not read the output.

## Test against a server

To test what [the HTTP client](http.md) sends and how a command reports each reply, start a server in the test. Leave `deps` out and give its address as the Setting, such as `env: { SHOP_URL: "http://127.0.0.1:8080", SHOP_TOKEN: "test-token" }`. With `Retry-After: 0` in a reply such as a 503, the client sends the request again without a wait.

## Check the whole CLI

`checkCli` finds what the types cannot see. It loads every command, generates every `--help` and `--schema`, and checks the input of each Example, and [the skills and the registry](publishing.md) of the package. It runs no handler.

```ts
// src/cli.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkCli } from "@aclx/core/testing";

import { cli } from "./cli.js";

test("the CLI has no problems", async () => {
  assert.deepEqual(await checkCli(cli), []);
});
```

It returns a list of `{ path, message }`, where `path` is the command, or `""` for the CLI itself.

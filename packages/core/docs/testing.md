---
title: Test a CLI
description: Run commands in process with testCli and Dependencies of your own, and check the whole CLI with checkCli.
---

# Test a CLI

`@aclx/core/testing` works in any test runner. `testCli` runs a command through all the steps of [a Run](runs.md), without a process, and returns what the caller would see.

```ts
// src/refund.test.ts
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

import type { SignedInView } from "@aclx/core";
import { assertFail, assertOk, testCli } from "@aclx/core/testing";

import { cli } from "./cli.js";
import createDeps from "./deps.js";
import type { settings } from "./settings.js";
import type { Refund, Shop } from "./shop.js";

const env = { SHOP_URL: "https://shop.example.com", SHOP_TOKEN: "test-token" };

const shopThatAnswers = (refund: Refund): Shop => ({
  order: async () => null,
  orders: async () => null,
  total: async () => 0,
  refund: async () => refund,
  invoice: async () => null,
  addProduct: async () => "product_1",
  setPhoto: async () => true,
  expiredCoupons: async () => [],
  removeCoupons: async () => {},
  startExport: async () => ({ id: "export_1", state: "running" }),
  exportStatus: async () => null,
  isOpen: async () => true,
});

const replaced = (shop: Shop) => (view: SignedInView<typeof settings>) => ({
  ...createDeps(view),
  shop,
});

test("pays an order back", async () => {
  await using shop = testCli(cli, {
    env,
    deps: replaced(shopThatAnswers({ ok: true, value: "refund_1" })),
  });

  const result = await shop.run(
    "order refund",
    { id: "order_7", amount: 20 },
    { flags: { yes: true } },
  );

  assertOk(result);
  assert.deepEqual(result.envelope.data, { refundId: "refund_1" });
});

test("tells the caller to look at the order when no reply came", async () => {
  await using shop = testCli(cli, {
    env,
    deps: replaced(shopThatAnswers({ ok: false, reason: "no-reply" })),
  });

  const result = await shop.run(["order", "refund", "order_7", "--amount", "20", "--yes"]);

  assertFail(result, "UNAVAILABLE");
  assert.equal(result.envelope.error.outcome, "unknown");
  assert.equal(result.envelope.error.recovery.command, "shop order get order_7");
  assert.equal(result.exitCode, 4);
});

test("tells the caller to look at the order when the time ran out", async () => {
  await using shop = testCli(cli, {
    env,
    deps: (view) =>
      replaced({
        ...shopThatAnswers({ ok: true, value: "refund_1" }),
        refund: async () => {
          await once(view.signal, "abort");
          return { ok: false, reason: "no-reply" };
        },
      })(view),
  });

  const result = await shop.run(
    "order refund",
    { id: "order_7", amount: 20 },
    { flags: { yes: true, timeout: "500ms" } },
  );

  assertFail(result, "DEADLINE_EXCEEDED");
  assert.equal(result.envelope.error.outcome, "unknown");
  assert.equal(result.envelope.error.recovery.command, "shop order get order_7");
});

test("tells the caller to look at the order after Ctrl+C", async () => {
  const { promise: interrupt, resolve: interrupts } =
    Promise.withResolvers<(signal: "SIGINT" | "SIGTERM") => void>();
  await using shop = testCli(cli, {
    env,
    deps: replaced({
      ...shopThatAnswers({ ok: true, value: "refund_1" }),
      refund: async () => {
        (await interrupt)("SIGINT");
        return { ok: false, reason: "no-reply" };
      },
    }),
  });

  const result = await shop.run(
    "order refund",
    { id: "order_7", amount: 20 },
    { flags: { yes: true }, interrupts },
  );

  assertFail(result, "CANCELLED");
  assert.equal(result.exitCode, 130);
  assert.equal(result.envelope.error.outcome, "unknown");
});
```

## Two ways to call `run`

- **`run("order refund", input, options)`** takes the input as the command declares it, and types the input and the result. Flags such as `--yes`, `--dry-run` and `--timeout` go in `options.flags`, as `yes`, `dryRun` and `timeout`. A CLI with Settings takes `profile` there too.
- **`run(["order", "refund", ...], options)`** takes the arguments as a shell passes them. Use it to test wrong input.

Both return `envelope`, `exitCode`, `stdout`, `stderr` and `artifacts`. In a typed run, `envelope.next` is the command that [`pending`](runs.md#when-the-work-goes-on-after-the-run) named. When your code threw, `thrown` holds the error.

A Run gets nothing from the real environment: `env` is empty, stdin is empty, the clock stands still, and the working and home directories are fresh ones, removed at the end of `await using`. Set `env`, `stdin`, `cwd` and the rest for the client or for one Run. See `RunOptions` in [test-cli.d.ts](../dist/modules/testing/test-cli.d.ts).

The clock that stands still, which `now` sets, is the framework's own. It dates the `runId`, measures `durationMs` and tells whether a sign-in has expired. `Date.now()` in your code gives the real time. To set that too, let your [Dependencies](dependencies.md) give your handlers the time, or use the fake timers of your test runner.

`timeout` is the exception: it runs on real time. Let a client of your own wait for `signal`, as the third test does, and choose a time long enough to reach it on a slow machine. When the time is up earlier, the `outcome` is `not_started` and your client is never called.

A handler that sleeps between two requests, such as [`export-wait`](runs.md#limit-a-run-with---timeout), need not make its test wait. Use the fake timers of your test runner, and move them on each time your client has answered. They must cover `setTimeout`, `clearTimeout`, `performance` and `node:timers/promises`. In Vitest that is `vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"], fakeNodeBuiltins: true })`. Without `fakeNodeBuiltins` a `sleep` from `node:timers/promises` really sleeps.

`interrupts` stands in for [Ctrl+C and SIGTERM](runs.md#ctrlc-and-sigterm), and no signal reaches the test process. The framework calls it when the Run starts, with a function that interrupts this one Run. Pass the `resolve` of a promise, as the last test does, and the promise gives you that function. Call it with `"SIGINT"` or `"SIGTERM"` at the moment you want to test, such as in a client of your own. It has no effect after the Run.

A handler that never ends does not hang the test once the Run is stopped: the framework stops waiting [500 ms later](runs.md#after-a-run-is-stopped). Where the real CLI then ends the process, the test goes on, and so does whatever the handler left running.

[An error that nobody handles](runs.md#an-error-that-nobody-handles) fails the test even if every assertion holds: the test runner reports it, and the result of the run does not show it. An example is `b` in `await a; await b`, when both follow `signal` and the Run is stopped. The real CLI answers all the same. Await such promises together, with `await Promise.all([a, b])`.

A handler that prints to stdout, with `console.log` for example, fails here with `INTERNAL`. The real CLI does not check this, and the caller could then not read its output.

## Replace the Dependencies

`deps` takes the place of [the factory](dependencies.md) and has its type. The [Settings](settings.md) and [the sign-in](signing-in.md#test-with-a-token) are checked all the same, so give `env` a variable for each required one, as the tests above do. No [Profile](settings.md#keep-values-in-a-profile) exists in a test until one of its Runs creates it with `self profile set`, and the Runs of one client share it. Leave `deps` out and pass `env` to test the factory itself, or the CLI against a real service.

## Check the whole CLI

`checkCli` finds what the types cannot see. It loads every command, generates every `--help` and `--schema`, and checks the input of each Example, [every skill](publishing.md#skills) the package ships and the [registry](publishing.md#install-and-upgrade) that a command would install it from. It runs no handler and builds no Dependencies.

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

It returns a list of `{ path, message }`, where `path` is the command, or `""` for the CLI itself, and an empty list when all is well.

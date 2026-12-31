---
title: Test a CLI
description: Run commands in process with testCli against a server that the test starts, or with Dependencies of your own, and check the whole CLI with checkCli.
---

# Test a CLI

`@aclx/core/testing` works in any test runner. `testCli` runs a command through all the steps of [a Run](failures.md#what-the-framework-reports-itself), without a process, and returns what the caller would see. Start a server in the test, and the real [HTTP client](http.md) sends its requests there. It does not use `fetch`, so a test that replaces `fetch` catches nothing:

```ts
// src/refund.test.ts
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { test } from "node:test";

import { assertFail, assertOk, testCli } from "@aclx/core/testing";

import { cli } from "./cli.js";

async function shopThat(answers: RequestListener) {
  const server = createServer(answers).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(typeof address === "object" && address !== null);
  const env = { SHOP_URL: `http://127.0.0.1:${address.port}`, SHOP_TOKEN: "test-token" };
  const client = testCli(cli, { env });
  return {
    run: client.run,
    [Symbol.asyncDispose]: async () => {
      await client[Symbol.asyncDispose]();
      server.closeAllConnections();
      server.close();
    },
  };
}

test("pays an order back", async () => {
  await using shop = await shopThat((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ refundId: "refund_1" }));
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
  await using shop = await shopThat((request) => request.socket.destroy());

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

With `Retry-After: 0` in a reply such as a 503, the client sends the request again without a wait.

## What a Run gets

A Run gets nothing from the real environment: `env` and `stdin` are empty, and the working and home directories are fresh ones, removed at the end of `await using`. Set what a test needs for the client or for one Run; see `RunOptions` in [test-cli.d.ts](../dist/modules/testing/test-cli.d.ts). [The Settings](connect.md#settings) and [the sign-in](accounts.md) are checked as in the real CLI, so give `env` a variable for each required one. Any text will do as the token.

- **`deps`** takes the place of [the factory](connect.md#the-factory) and has its type: `testCli(cli, { env, deps: () => ({ service }) })`. Use it for [a client of your own](own-client.md), or where a test cannot open a port.
- **`now`** sets the clock of the framework only. `Date.now()` in your code gives the real time.
- **`flags.timeout`** runs on real time. Choose one long enough to reach the request on a slow machine.
- **`interrupts`** stands in for Ctrl+C. The framework calls it with a function that interrupts the Run when you call it with `"SIGINT"` or `"SIGTERM"`.
- **To test with a stored sign-in**, let a Run of the client sign in first, with `--token-file -` and the token as `stdin`, and without the variable: the Runs of one client share what they store.
- **Code that prints to stdout**, in a handler, a schema or a module that loads, makes `run` reject here with `Stray output`, and `checkCli` reports what it meets. The real CLI does not check this, and its caller could not read the output.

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

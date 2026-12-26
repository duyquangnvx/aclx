---
title: Sign in to a service
description: Require a sign-in for the CLI's commands, get the access token in the Dependencies factory, exempt a command, and test with a token.
---

# Sign in to a service

Declare `auth: {}` in `defineCli` when your commands act on somebody's account. The framework then makes sure that a command has an access token before it calls any code of your app, and gives the token to [the Dependencies factory](dependencies.md).

`auth` needs [`settings`](settings.md), since a sign-in is for the service they name. Without them it is a type error, and `defineCli` throws. [The CLI of these examples](dependencies.md) declares both.

## The variable with the token

The access token comes from the environment variable `<NAME>_TOKEN`, which is `SHOP_TOKEN` for the CLI `shop`. You declare no name for it. It signs in the one call that it is set for, and the framework never stores it.

Without a token every command fails, with `--dry-run` too:

```text
$ shop order get order_7
{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"This command needs a sign-in, and SHOP_TOKEN is not set. Ask the user to set it to an access token","outcome":"not_started","recovery":{"strategy":"manual"}},"meta":{...}}
```

- **When:** after the input, `--yes` and the Settings, just before the factory. So wrong input is reported first, and nothing has started when the sign-in is missing.
- **An empty variable counts as unset.** One that holds a line break, or another character outside printable ASCII, fails in the same way, and the message says so.
- **The framework does not ask the service** whether the token is still good. When the service refuses it, [your handler says so](#when-the-service-refuses-the-token).
- `--help`, `--schema`, `--context`, `--version` and the commands under `self` need no sign-in.

You do not declare the code: `--schema` lists `AUTH_REQUIRED` for every command. `shop --context` lists `SHOP_TOKEN` beside [the variables of the Settings](settings.md#how-agents-learn-the-variables).

## Use the token

Type the factory's parameter as `SignedInView<typeof settings>`, which is `HostView<typeof settings>` with `token()` added. `token()` returns a promise of the access token. Hand the function to your client, as [`createDeps`](dependencies.md) does, and let the client call it for each request. A factory that asks for `token()` on a CLI without `auth` is a type error.

Do not read the variable from `env` yourself.

What `--debug` prints of an error has `***` in place of the token. What your code returns or prints itself is not covered.

## A command that needs no account

A command that works for anyone, such as a health check, declares `auth: false`:

```ts
// src/commands/status.ts
import { defineCommand } from "@aclx/core";
import { z } from "zod";

export const input = {};

export default defineCommand({
  description: "Say whether the shop is open",
  input,
  output: z.object({ open: z.boolean() }),
  execution: { effect: "read" },
  auth: false,
  run: async ({ deps: { shop } }) => ({ open: await shop.isOpen() }),
});
```

The framework does not check the sign-in for it. The Settings are checked all the same, and the factory still gets `token()`, which gives the token when there is one. Without one it rejects, so let the client send this request without asking for it.

When `token()` rejects and your code lets the error through, the Run ends with `AUTH_REQUIRED`, and with the `outcome` of [the step it was in](runs.md#what-happens-in-a-run): `not_started` in the factory, `not_applied` in a `plan` or on a `read` command, and `unknown` in the `run` of a `write`. To keep it that way:

- **Call `token()` before the `try`** that turns a failed request into a lost reply, as [`post`](dependencies.md#stop-requests-with-signal) does. Otherwise your client reports a network failure.
- **Keep the error as the `cause`** when you wrap it: `throw new Error("...", { cause: error })`. The framework finds it there, however deep, and in the `errors` of an `AggregateError`. An error that hides it is `INTERNAL`.

When your code catches the error and returns a `fail()` of its own, that counts.

## When the service refuses the token

A token may have expired or been revoked. Return `fail("AUTH_REQUIRED", { message })` when the service answers with 401, and list the code in the command's `errors`. `--schema` lists it either way, but the type of `fail()` follows what the command declares.

## Test with a token

`testCli` checks the sign-in as the real CLI does, also when `deps` replaces the factory. Set the variable in `env`, for the client or for one Run. Any text will do, unless your client talks to a real service.

```ts
// src/signing-in.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertFail, testCli } from "@aclx/core/testing";

import { cli } from "./cli.js";

test("asks for a sign-in before it calls the shop", async () => {
  await using shop = testCli(cli, { env: { SHOP_URL: "https://shop.example.com" } });

  const result = await shop.run("order get", { id: "order_7" });

  assertFail(result, "AUTH_REQUIRED");
  assert.equal(result.envelope.error.outcome, "not_started");
});
```

The tests in [testing.md](testing.md) run with `SHOP_TOKEN`. To test what your client sends, leave `deps` out and let `SHOP_URL` name a server that the test starts.

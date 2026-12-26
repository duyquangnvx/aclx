---
title: Sign in to a service
description: Require a sign-in for the CLI's commands, let a person store an access token with a Profile, get the token in the Dependencies factory, exempt a command, and test all of it.
---

# Sign in to a service

Declare `auth` in `defineCli` when your commands act on somebody's account. The framework then stores the access token that a person gives the CLI, makes sure that a command has one before it calls any code of your app, and gives it to [the Dependencies factory](dependencies.md).

```ts
// src/auth.ts
import type { AuthOptions, SettingsOf } from "@aclx/core";
import { z } from "zod";

import type { settings } from "./settings.js";

const accountSchema = z.object({ id: z.string(), name: z.string() });

export default function createAuth({ url }: SettingsOf<typeof settings>): AuthOptions {
  return {
    identify: async (token, signal) => {
      const headers = { authorization: `Bearer ${token}` };
      const response = await fetch(new URL("/account", url), { headers, signal });
      if (!response.ok) throw new Error(`The shop answered ${response.status}`);
      return accountSchema.parse(await response.json());
    },
  };
}
```

The declaration is `auth: { server: "url", methods: ["token"], load: async () => import("./auth.js") }`, as in [the CLI of these examples](dependencies.md).

- **`server`** is the key of the [Setting](settings.md) with the address of the service. A token goes only to [the server it was stored for](#the-token-goes-to-one-server). A key that is no Setting is a type error, and so is `auth` without `settings`.
- **`methods`** lists how a person can sign in. `token` is the only one: the person gives the CLI an access token that they already have.
- **`load`** imports the module above only when somebody signs in. Its default export gets the Settings.
- **`identify`** is optional. It asks the service whose token it is and returns `{ id, name }`, which the commands below show. When it throws or returns something else, the sign-in is stored all the same, without an account and with the warning `IDENTIFY_FAILED`. The warning does not repeat what it threw.

## Sign in and out

Every CLI with `auth` has these commands, and you write nothing for them:

| Command                                    | What it does                                                            |
| ------------------------------------------ | ----------------------------------------------------------------------- |
| `shop self auth login --token-file <path>` | Stores the token in the file with the Profile; `-` reads it from a pipe |
| `shop self auth logout`                    | Removes the sign-in and keeps the Profile; needs `--yes`                |

```text
$ shop self auth login --profile live --token-file token.txt
{"ok":true,"data":{"profile":"live","server":"https://shop.example.com","account":{"id":"account_1","name":"Ana"}},"meta":{...,"profile":"live"}}
```

Both act on [the Profile a command would use](settings.md#choose-the-profile), and never on a guess when there are several.

- **Without any Profile**, `login` creates `default` and stores the server in it, which `SHOP_URL` has to name then. A Profile that has no server of its own gets it too. Other Settings that come from variables are not stored.
- **Signing in again** replaces the token, also with one of another account. The result names the new account.
- **`login` checks only the form of the token.** Whether it works shows in `account`, or in the next command.
- **`self profile list`** shows the server and the account of each Profile, and [`self profile show`](settings.md#see-where-a-value-comes-from) what would sign a command in. No command prints a token.
- **`self profile delete`** removes the sign-in with the Profile.

The token is kept in the folder `sign-ins` in the CLI's configuration folder, in a file that only the user can read (mode 0600, in a folder with 0700). Windows has no such modes: there the rights of the user's profile folder protect it. Every program that the user runs can read the file. When it holds something else, commands fail with `USER_ACTION_REQUIRED` and its path, and only `logout` and `self profile delete` take it away.

Tell users to pass a path, or a pipe from a secret manager. An agent that writes the token into a command or a heredoc has it in its transcript.

## Without a sign-in

Every command then fails, with `--dry-run` too:

```text
$ shop order get order_7 --profile live
{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"A sign-in is needed, and the Profile 'live' has none. Ask the user to put an access token in a file and give its path to 'shop self auth login --profile live --token-file <path>'","outcome":"not_started","recovery":{"strategy":"manual","command":"shop self auth login --profile live","argv":["shop","self","auth","login","--profile","live"]}},"meta":{...,"profile":"live"}}
```

- **When:** after the input, `--yes` and the Settings, just before the factory. So wrong input is reported first, and nothing has started when the sign-in is missing.
- **The framework does not ask the service** whether the token is still good. When the service refuses it, [your handler says so](#when-the-service-refuses-the-token).
- `--help`, `--schema`, `--context`, `--version` and the commands under `self` need no sign-in.

You do not declare the code: `--schema` lists `AUTH_REQUIRED` for every command.

## The token goes to one server

A sign-in is for the server that the Profile named when the person signed in. When a command has another one, it fails before your code is called, so nothing is sent:

- **A variable such as `SHOP_URL` names another server:** `USER_ACTION_REQUIRED`, and the message names the variable. `login` fails in the same way when the variable and the Profile disagree. Use a Profile for each server.
- **The value in the Profile was changed:** `AUTH_REQUIRED`, so the person signs in to the new one.

The two are compared as they were written, before any `.transform()`. So `https://shop.example.com` and `https://shop.example.com/` count as different.

No token goes to an `http:` address either, except on the same machine (`localhost`, `127.0.0.1` or `[::1]`). That is `USER_ACTION_REQUIRED` too, in `login` and in every command. The framework can tell only when the Setting holds a whole URL.

## A token for one call

The variable `<NAME>_TOKEN`, which is `SHOP_TOKEN` for the CLI `shop`, signs in the one call that it is set for, as CI needs it. The framework never stores it. Everywhere else a stored sign-in is better, since variables end up in logs and in every child process.

- **A command with it uses no Profile**, not the one of the project and not the only one there is. Its Settings come from variables and defaults, and `meta.profile` is `null`.
- **With a Profile that `--profile` or `SHOP_PROFILE` names as well**, the command fails with `USER_ACTION_REQUIRED`, and the message names both.
- **`login` fails with `USER_ACTION_REQUIRED`** while it is set, before it reads the file, because no command would use what it stores. `logout` and `self profile` work on what is stored, and `self profile show` says that the variable is in use.
- **An empty variable counts as unset.** One that holds a line break, or another character outside printable ASCII, is `AUTH_REQUIRED`, and the message says why.

`shop --context` lists it beside [the variables of the Settings](settings.md#how-agents-learn-the-variables).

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

A token may have expired or been revoked. The framework keeps a stored one, since the refusal may have another reason, and a new `login` replaces it. Return `fail("AUTH_REQUIRED", { message })` when the service answers with 401, and list the code in the command's `errors`. `--schema` lists it either way, but the type of `fail()` follows what the command declares.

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

The tests in [testing.md](testing.md) run with `SHOP_TOKEN`. To test with a stored token, let a Run of the client sign in first, with `--token-file -` and the token as [`stdin`](testing.md), and without `SHOP_TOKEN` in `env`: the Runs of one client share what they store. To test what your client sends, leave `deps` out and let `SHOP_URL` name a server that the test starts.

---
title: Sign in to a service
description: Require a sign-in for the CLI's commands, let a person approve it through a link or store an access token, get the token in the Dependencies factory, exempt a command, and test all of it.
---

# Sign in to a service

Declare `auth` in `defineCli` when your commands act on somebody's account. The framework then signs a person in, stores and renews the access token, makes sure that a command has one before it calls your code, and gives it to [the Dependencies factory](dependencies.md).

The declaration is `auth: { server: "url", methods: ["browser", "device", "token"], load: async () => import("./auth.js") }`, as in [the CLI of these examples](dependencies.md):

- **`server`** is the key of the [Setting](settings.md) with the address of the service.
- **`methods`** lists [how a person can sign in](#choose-the-methods), the preferred one first.
- **`load`** imports a module whose default export gets the Settings and returns the `AuthOptions` for these methods:

```ts
// src/auth.ts
import type { AuthOptions, SettingsOf } from "@aclx/core";
import { createHttpClient } from "@aclx/core/http";
import { z } from "zod";

import type { settings } from "./settings.js";

export default function createAuth({
  url,
  timeoutMs,
}: SettingsOf<typeof settings>): AuthOptions<"browser" | "device" | "token"> {
  return {
    issuer: new URL(url).origin,
    clientId: "shop-cli",
    scopes: ["orders", "products"],
    identify: async (token, signal) => {
      const service = createHttpClient({
        service: "the shop",
        url,
        token: async () => token,
        timeoutMs,
        signal,
      });
      const account = await service.read({
        path: ["account"],
        reply: z.object({ id: z.string(), name: z.string() }),
      });
      if (account.ok) return account.value;
      throw new Error(account.message);
    },
  };
}
```

- **`issuer`** is the address of the authorization server, exactly as its metadata ([RFC 8414](https://www.rfc-editor.org/rfc/rfc8414.html)) names it. For a server without metadata, give `endpoints` instead: `{ authorization, deviceAuthorization, token, revocation }`, where `authorization` is for `browser`, `deviceAuthorization` for `device`, and `revocation` is optional.
- **`clientId`** is the name under which the server knows your CLI, and **`scopes`** is what it asks for.
- **`clientSecret`** is only for a server that insists on one. It ships with your CLI, so it is not confidential.
- **`identify`** is optional. It asks the service whose token it is, which the commands then show. When it throws, the sign-in is stored without an account.

With the method `token` alone, everything here is optional.

## Choose the methods

- **`browser`:** the person opens a link on the machine that runs the CLI, and approves. Offer it first, once you have [registered its address](#register-the-redirect-address). It is safer than `device`, because the approval comes back to the machine that asked for it.
- **`device`:** the person opens a link on any device, compares a code, and approves. Offer it too, for a CLI that runs on a remote machine or in a container.
- **`token`:** the person puts an access token that they already have in a file. Offer it when your service gives its users tokens.

### Register the redirect address

With `browser`, the server sends the browser back to the CLI at an address that has to be registered for your `clientId`. For `issuer: "https://shop.example.com"` register `http://127.0.0.1/callback/shop.example.com`:

- **The last part is the host** of `issuer`, or of `endpoints.authorization`, with its port unless that is the default one, such as `login.example.com:8443`.
- **Leave the port of `127.0.0.1` out**, since each sign-in uses a free one, and add no slash at the end.
- **GitHub's OAuth apps** also need a `clientSecret` for `browser`. **Microsoft Entra** promises to ignore the port only for `localhost`, so try a sign-in before you offer `browser` there, and offer `device`.

To see the whole address, look at `redirect_uri` in a link of `login`. When it is not registered, the server shows the person an error, and `finish` waits until the time is over.

## What the user of your CLI does

Every CLI with `auth` has these commands, and you write nothing for them:

| Command                                    | What it does                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `shop self auth login`                     | Starts a sign-in with the first method that is not `token`, and returns the link                 |
| `shop self auth login --method device`     | The same with another method                                                                     |
| `shop self auth finish`                    | Waits until the user has approved it, and stores the sign-in                                     |
| `shop self auth login --token-file <path>` | Stores the token in the file; `-` reads it from a pipe                                           |
| `shop self auth logout`                    | Removes the sign-in, and ends it at the server unless it came from `--token-file`; needs `--yes` |

The agent shows the user the link that `login` returns at once, and then runs the command under `next`:

```text
$ shop self auth login
{"ok":true,"data":{"profile":"default","server":"https://shop.example.com","link":"https://shop.example.com/authorize?response_type=code&...","instructions":"Open the link in a browser on the machine that runs shop. If the browser shows an error after the approval, reload that page while 'shop self auth finish' waits","expiresAt":"2026-01-01T00:15:00.000Z"},"next":{"command":"shop self auth finish --profile default","argv":[...]},"meta":{...}}
$ shop self auth finish --profile default --timeout 90s
{"ok":true,"data":{"profile":"default","server":"https://shop.example.com","account":{"id":"account_1","name":"Ana"}},"meta":{...}}
```

When you write [a skill](publishing.md#skills) for the CLI, say this in it:

- Show the user `link` and `instructions`, and with `device` also `code`, which they compare with the one on the page. Then run the command under `next` at once.
- Give `finish` a `--timeout` that ends before the harness stops the command. After `DEADLINE_EXCEEDED`, run it again: the link stays good.
- The link of `browser` opens only on the machine that runs the CLI. Anywhere else, use `--method device`.
- Never type a token into a command. The user puts it in a file, or pipes it from a secret manager.

The sign-in is stored with [the Profile](settings.md#keep-values-in-a-profile), in a file that only the user can read. Without any Profile, `login` creates `default`. No command prints a token.

## When a command has no sign-in

It fails before your code is called, and names the command to run. You do not declare the code:

```text
$ shop order get order_7 --profile live
{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"A sign-in is needed, and the Profile 'live' has none","outcome":"not_started","recovery":{"strategy":"manual","command":"shop self auth login --profile live","argv":["shop","self","auth","login","--profile","live"]}},"meta":{...}}
```

- **A token goes only to the server that it was stored for.** When a variable or a changed Profile names another one, the command fails, and the message says what to do. No token goes to an `http:` address, except on the same machine.
- **An expired access token is renewed** when the server gave a refresh token with it, before the factory and inside `token()`. When the server cannot be reached, the command fails with `UNAVAILABLE`.
- **A process that is killed while it renews can lose the sign-in**, since the server has made the old refresh token worthless. So a harness passes `--timeout`, or sends SIGTERM and waits 10 seconds. For the same reason, sign in on each machine and do not copy the files.

### A token for one call

The variable `<BIN>_TOKEN`, such as `SHOP_TOKEN`, signs in the one call that it is set for, as CI needs it. That call uses no Profile, so its Settings come from variables and defaults. Together with `--profile` or `<BIN>_PROFILE`, or in `login` and `finish`, it is `USER_ACTION_REQUIRED`.

## Use the token

Type the factory's parameter as `SignedInView<typeof settings>`, which adds `token()` to the `HostView`. Hand the function itself to [the HTTP client](http.md), as [`createDeps`](dependencies.md) does. The client calls it for each request, and gets another token after a 401. Do not read the variable from `env` yourself.

With an SDK, or a request that the client does not send, do this in your own code:

1. Call `await token()` before the `try` that turns a failed request into a lost reply, and let its error through. The Run then ends with the right code, such as `AUTH_REQUIRED`. When you wrap the error, keep it as the `cause`.
2. After a 401, call `token({ refused })` with the token that was refused, and send the request once more with the one you get. A 401 changed nothing, so this is safe for a write too.
3. When that is a 401 as well, return `fail("AUTH_REQUIRED", { message })`. Say only what happened: the framework adds how to sign in again.

When the command has already changed something, catch the error of `token()` as well, and return a `fail()` that is `partial` and names it.

## A command that needs no account

A command that works for anyone, such as a health check, declares `auth: false` in `defineCommand`. The framework does not check the sign-in for it. `token()` rejects when there is none, so send its requests with [`token: false`](http.md#a-request).

## Test with a token

[`testCli`](testing.md) checks the sign-in as the real CLI does. Set the variable in `env`, such as `SHOP_TOKEN: "test-token"`, for the client or for one Run. Any text will do. To test with a stored sign-in, let a Run of the client sign in first, with `--token-file -` and the token as `stdin`, and without the variable: the Runs of one client share what they store.

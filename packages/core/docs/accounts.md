---
title: Profiles and sign-in
description: Let a person sign in through a link or with a token, keep several services or accounts under names, and know what the CLI's users run for it.
---

# Profiles and sign-in

A **Profile** holds values for [the Settings](connect.md#settings) and a sign-in under one name on the user's machine, so a user of two servers or accounts has a Profile for each. Every CLI with Settings has Profiles, and you write nothing for them.

Declare `auth` when your commands act on somebody's account. The framework then signs a person in, stores and renews the access token, makes sure that a command has one before it calls your code, and gives it to [the factory](connect.md#the-factory).

The declaration is `auth: { server: "url", methods: ["browser", "device", "token"], load: async () => import("./auth.js") }` in `defineCli`, as in [the CLI of these examples](connect.md):

- **`server`** is the key of the Setting with the address of the service.
- **`methods`** lists [how a person can sign in](#choose-the-methods), the preferred one first.
- **`load`** imports a module whose default export gets the Settings and returns the `AuthOptions` for these methods:

```ts
// src/auth.ts
import type { AuthOptions, SettingsOf } from "@aclx/core";
import { z } from "zod";

import { createService } from "./service.js";
import type { settings } from "./settings.js";

export default function createAuth(
  values: SettingsOf<typeof settings>,
): AuthOptions<"browser" | "device" | "token"> {
  return {
    issuer: new URL(values.url).origin,
    clientId: "shop-cli",
    scopes: ["orders", "products"],
    identify: async (token, signal) => {
      const service = createService({ settings: values, token: async () => token, signal });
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

**A command that works for anyone**, such as a health check, declares `auth: false` in `defineCommand`. The framework does not check the sign-in for it. `token()` rejects when there is none, so send its requests with [`token: false`](http.md#a-request).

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

## What the user of your CLI runs

| Command                                    | What it does                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `shop self auth login`                     | Starts a sign-in with the first method that is not `token`, and returns the link                 |
| `shop self auth login --method device`     | The same with another method                                                                     |
| `shop self auth finish`                    | Waits until the user has approved it, and stores the sign-in                                     |
| `shop self auth login --token-file <path>` | Stores the token in the file; `-` reads it from a pipe                                           |
| `shop self auth logout`                    | Removes the sign-in, and ends it at the server unless it came from `--token-file`; needs `--yes` |
| `shop self profile set <profile>`          | Creates the Profile, or changes the values given. It has a flag for each Setting                 |
| `shop self profile list`                   | Lists the Profiles with their values, and the account each is signed in to                       |
| `shop self profile show`                   | Shows the Profile a command would use, and where each value comes from                           |
| `shop self profile bind <profile>`         | Uses the Profile for every command in this project; `unbind` ends that                           |
| `shop self profile delete <profile>`       | Removes the Profile and its sign-in; needs `--yes`                                               |

```text
$ shop self profile set live --url https://shop.example.com
{"ok":true,"data":{"profile":"live","created":true,"settings":{"url":"https://shop.example.com"}},"meta":{...}}
$ shop self auth login --profile live
{"ok":true,"data":{"profile":"live","server":"https://shop.example.com","link":"https://shop.example.com/authorize?response_type=code&...","instructions":"Open the link in a browser on the machine that runs shop. If the browser shows an error after the approval, reload that page while 'shop self auth finish' waits","expiresAt":"2026-01-01T00:15:00.000Z"},"next":{"command":"shop self auth finish --profile live","argv":[...]},"meta":{...}}
$ shop self auth finish --profile live --timeout 90s
{"ok":true,"data":{"profile":"live","server":"https://shop.example.com","account":{"id":"account_1","name":"Ana"}},"meta":{...}}
```

Without any Profile, `login` creates `default`. The files are in the CLI's configuration folder, which `<BIN>_CONFIG_DIR` moves, and only the user can read those with a sign-in. No command prints a token.

When you write [a skill](publishing.md#skills) for the CLI, say this in it:

- Show the user `link` and `instructions`, and with `device` also `code`, which they compare with the one on the page. Then run the command under `next` at once.
- Give `finish` a `--timeout` that ends before the harness stops the command. After `DEADLINE_EXCEEDED`, run it again: the link stays good.
- The link of `browser` opens only on the machine that runs the CLI. Anywhere else, use `--method device`.
- Never type a token into a command. The user puts it in a file, or pipes it from a secret manager.

## Which Profile a command uses

A command uses the first of these:

1. The Profile that `--profile` names. Every command takes the flag.
2. The Profile that `<BIN>_PROFILE` names, such as `SHOP_PROFILE`.
3. The Profile of the project that the working directory is in, set with `bind`.
4. The only Profile there is.

With several and no choice, the command fails with `AMBIGUOUS` and names them. A name that does not exist is `NOT_FOUND`.

`meta.profile` in the Envelope is the Profile that the Run used, or `null`. A command that [`next`](failures.md#error-codes) suggests carries `--profile` with it, so your handler does nothing for it.

No file in a project changes a Setting or the Profile, not a `.env` either. Whoever writes to a repository could otherwise send the user's token to a server of their own.

### A token for one call

The variable `<BIN>_TOKEN`, such as `SHOP_TOKEN`, signs in the one call that it is set for, as CI needs it. That call uses no Profile, so its Settings come from variables and defaults. Together with `--profile` or `<BIN>_PROFILE`, or in `login` and `finish`, it is `USER_ACTION_REQUIRED`.

## When a command has no sign-in

It fails before your code is called, and names the command to run. You do not declare the code:

```text
$ shop order get order_7 --profile live
{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"A sign-in is needed, and the Profile 'live' has none","outcome":"not_started","recovery":{"strategy":"manual","command":"shop self auth login --profile live","argv":["shop","self","auth","login","--profile","live"]}},"meta":{...}}
```

- **A token goes only to the server that it was stored for.** When a variable or a changed Profile names another one, the command fails, and the message says what to do. No token goes to an `http:` address, except on the same machine.
- **An expired access token is renewed** when the server gave a refresh token with it, before the factory and inside `token()`. When the server cannot be reached, the command fails with `UNAVAILABLE`.
- **A process that is killed while it renews can lose the sign-in**, since the server has made the old refresh token worthless. So a harness passes `--timeout`, or sends SIGTERM and waits 10 seconds. For the same reason, sign in on each machine and do not copy the files.

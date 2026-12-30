---
title: Sign in to a service
description: Require a sign-in for the CLI's commands, let a person approve it through a link or store an access token, get the token in the Dependencies factory, exempt a command, and test all of it.
---

# Sign in to a service

Declare `auth` in `defineCli` when your commands act on somebody's account. The framework then signs a person in and stores the access token, makes sure that a command has one before it calls any code of your app, and gives it to [the Dependencies factory](dependencies.md).

```ts
// src/auth.ts
import type { AuthOptions, SettingsOf } from "@aclx/core";
import { createHttpClient } from "@aclx/core/http";
import { z } from "zod";

import type { settings } from "./settings.js";

const accountSchema = z.object({ id: z.string(), name: z.string() });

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
      const account = await service.read({ path: ["account"], reply: accountSchema });
      if (account.ok) return account.value;
      throw new Error(account.message);
    },
  };
}
```

The options are typed in [auth.d.ts](../dist/modules/definition/auth.d.ts), and the factory's parameter in [deps.d.ts](../dist/modules/definition/deps.d.ts).

The declaration is `auth: { server: "url", methods: ["browser", "device", "token"], load: async () => import("./auth.js") }`, as in [the CLI of these examples](dependencies.md).

- **`server`** is the key of the [Setting](settings.md) with the address of the service. A token goes only to [the server it was stored for](#the-token-goes-to-one-server). A key that is no Setting is a type error, and so is `auth` without `settings`.
- **`methods`** lists how a person can sign in, the preferred one first. [Choose the methods](#choose-the-methods) says which ones to offer.
- **`load`** imports the module above only when somebody signs in. Its default export gets the Settings. Give `AuthOptions` the same methods as the declaration, and the types ask for what those need. With `token` alone everything in it is optional.
- **`issuer`** is the address of the authorization server, and `browser` and `device` need it. The framework reads the endpoints from the server's metadata ([RFC 8414](https://www.rfc-editor.org/rfc/rfc8414.html)), which has to name exactly this `issuer`. A slash at the end counts. For a server without metadata, give [`endpoints`](#a-server-without-metadata) instead.
- **`clientId`** is the name under which the server knows your CLI, and **`scopes`** is what it asks for.
- **`clientSecret`** is only for a server that insists on one. It ships with your CLI, so anyone can read it: it is not confidential, and the server must not trust it.
- **`identify`** is optional. It asks the service whose token it is, here with [the HTTP client](http.md), and returns `{ id, name }`, which the commands below show. When it throws or returns something else, the sign-in is stored all the same, without an account and with the warning `IDENTIFY_FAILED`. The warning does not repeat what it threw.

### Choose the methods

| Method    | What the user does                                                     | Offer it                                                                      |
| --------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `browser` | Opens a link on the machine that runs the CLI, and approves            | First, once you have [registered its address](#register-the-redirect-address) |
| `device`  | Opens a link on any device, compares a code, and approves              | Also, for a CLI that runs on a remote machine or in a container               |
| `token`   | Puts an access token that they already have in a file or behind a pipe | When your service gives its users tokens, or has no OAuth server              |

- **`browser` is the safer one on the same machine.** The approval comes back to the machine that asked for it, so nobody can trick the user into approving a sign-in of their own. With `device` only the comparison of the code prevents that, which is why a flow for two devices [should not be used on one](https://www.rfc-editor.org/rfc/rfc10027.html#section-5).
- **Offer both where your server has both.** `browser` needs a browser on the machine that runs the CLI. `device` covers [only a few scopes at Google](https://developers.google.com/identity/protocols/oauth2/limited-input-device#allowedscopes), and an organisation can [block it at Microsoft](https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-block-authentication-flows).
- **`login` uses the first of `methods` that is not `token`**, and `--method` chooses another. A CLI with only one of `browser` and `device` has no `--method`.

### A server without metadata

Give the addresses yourself, in place of `issuer`:

```ts
// src/auth-endpoints.ts
import type { AuthOptions } from "@aclx/core";

export default function createAuth(): AuthOptions<"browser" | "device"> {
  return {
    endpoints: {
      authorization: "https://login.example.com/authorize",
      deviceAuthorization: "https://login.example.com/device/code",
      token: "https://login.example.com/token",
      revocation: "https://login.example.com/revoke",
    },
    clientId: "shop-cli",
    scopes: ["orders"],
  };
}
```

`authorization` is for `browser`, and `deviceAuthorization` for `device`. `revocation` is optional. Without it, signing out only removes the sign-in from the user's machine.

Prefer `issuer` when you can: with it the framework also checks that the answer in the browser comes from your server and no other ([RFC 9207](https://www.rfc-editor.org/rfc/rfc9207.html)).

### Register the redirect address

With `browser`, the server sends the user's browser back to the CLI, at an address on the user's own machine. A server accepts only an address that is registered for your `clientId`, so register this one:

| What the module names                                                 | The address to register                            |
| --------------------------------------------------------------------- | -------------------------------------------------- |
| `issuer: "https://shop.example.com"`                                  | `http://127.0.0.1/callback/shop.example.com`       |
| `issuer: "https://login.example.com:8443/shop"`                       | `http://127.0.0.1/callback/login.example.com:8443` |
| `authorization: "https://login.example.com/authorize"` in `endpoints` | `http://127.0.0.1/callback/login.example.com`      |

- **The last part is the host** of `issuer`, or of `authorization` when you give `endpoints`, in lower case, with its port unless that is the default one. The brackets of an IPv6 address are written `%5B` and `%5D`. To see the whole address, look at `redirect_uri` in a link of `login`.
- **Leave the port of `127.0.0.1` out.** Each sign-in uses one that is free, and a server [has to accept any](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3). It compares [the rest exactly](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1), so add no slash at the end.
- **Register one address at each server** when the users of your CLI can choose between several.
- **When it is not registered**, the server shows the user an error of its own and sends nothing back, so `finish` waits until the time is over.

Two servers that need more than this:

- **GitHub's OAuth apps** take the address as a callback URL and [accept any port](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#loopback-redirect-urls). They also need a `clientSecret` for `browser`. Leave wildcard matching off.
- **Microsoft Entra** takes an `http` address on `127.0.0.1` [only through the app manifest](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#prefer-127001-over-localhost), and its documentation promises to [ignore the port only for `localhost`](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#localhost-exceptions), which the framework does not use. Try a sign-in before you offer `browser` there, and offer `device`.

## Sign in and out

Every CLI with `auth` has these commands, and you write nothing for them:

| Command                                    | What it does                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------------- |
| `shop self auth login`                     | Starts a sign-in with the first method, and returns the link for the user           |
| `shop self auth login --method device`     | The same with another method                                                        |
| `shop self auth finish`                    | Waits until the user has approved it, and stores the sign-in with the Profile       |
| `shop self auth login --token-file <path>` | Stores the token in the file with the Profile; `-` reads it from a pipe             |
| `shop self auth logout`                    | Ends the sign-in at the server and removes it, but keeps the Profile; needs `--yes` |

A command exists only with a method that needs it: `finish` with `browser` or `device`, and `--token-file` with `token`.

With `browser` and `device`, signing in takes two calls, because an agent often sees the output of a command only when it has ended. `login` returns the link at once, and the command under `next` waits for the approval.

### In the browser

```text
$ shop self auth login --profile live
{"ok":true,"data":{"profile":"live","server":"https://shop.example.com","link":"https://shop.example.com/authorize?response_type=code&...","instructions":"Open the link in a browser on the machine that runs shop. If the browser shows an error after the approval, reload that page while 'shop self auth finish' waits","expiresAt":"2026-01-01T00:15:00.000Z"},"next":{"command":"shop self auth finish --profile live","argv":[...]},"meta":{...,"profile":"live"}}
```

Show the user `link` and `instructions`, then run the command under `next` at once.

- **The link works only on the machine that runs the CLI**, because the server sends the browser back to `127.0.0.1`. When the CLI runs in a container, on a remote machine or in a sandbox with a network of its own, use `--method device`.
- **`finish` is what the browser goes back to.** When the user approves while it does not run, the browser shows an error such as "refused to connect". The approval is not lost: the user reloads that page while `finish` waits. Chrome does it alone after some time, Firefox and Safari do not.
- **The page in the browser** then says that the CLI has the approval. Whether the sign-in worked is what `finish` answers. When the page says that the approval was not taken, the user keeps it open and loads it again while the next `finish` waits.
- **When the page of the server is an error**, such as one about a `redirect_uri`, the CLI's [address is not registered](#register-the-redirect-address) there. The user cannot repair that.
- **PKCE and `state`** protect the sign-in, and you configure nothing for them.

### With a device code

```text
$ shop self auth login --profile live --method device
{"ok":true,"data":{"profile":"live","server":"https://shop.example.com","link":"https://shop.example.com/device?user_code=WDJB-MJHT","shortLink":"https://shop.example.com/device","code":"WDJB-MJHT","expiresAt":"2026-01-01T00:10:00.000Z"},"next":{"command":"shop self auth finish --profile live","argv":[...]},"meta":{...,"profile":"live"}}
```

Show the user `link` and `code`, also when the link contains the code: they compare it with the one on the page. `shortLink` is for typing on another device, and is the same as `link` when the server has only one. Then run the command under `next`.

### Wait for the approval

```text
$ shop self auth finish --profile live
{"ok":true,"data":{"profile":"live","server":"https://shop.example.com","account":{"id":"account_1","name":"Ana"}},"meta":{...,"profile":"live"}}
```

| What happened                                                    | `finish` answers                                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The user approved, also when another `finish` ended first        | The Profile, the server and the account                                                |
| The user approved a newer link instead, or gave a token          | The same, when the token is for the same server                                        |
| `--timeout` ran out                                              | `DEADLINE_EXCEEDED` with `retry`: the sign-in still waits, so run the same command     |
| The server cannot be reached                                     | `UNAVAILABLE` with `retry`: the same                                                   |
| A proxy refuses the way to it, or its certificate is not trusted | `UNAVAILABLE` with `manual`: the same, once a person has mended what the message names |
| Another command has not finished its change in 30 seconds        | `UNAVAILABLE` with `retry`: the same                                                   |
| The user denied, the time is over, or nothing was started        | `AUTH_REQUIRED`, with the `login` to run under `error.recovery.command`                |
| `logout` ended the sign-in meanwhile                             | The same                                                                               |
| With `browser`: another program has the port of the link         | The same                                                                               |
| With `browser`: the answer came from another server              | The same, and nothing was sent to any server                                           |
| The Profile got another server and a new link meanwhile          | The same, and the `login` returns the new link                                         |
| With `browser`: the server refused the link itself               | `USER_ACTION_REQUIRED` with the reason, and `AUTH_REQUIRED` from then on               |

- **Give `finish` a `--timeout`** when whatever runs it stops commands after a while. A `finish` that was cut off is repeated without a new approval.
- **`login` again returns the same link** while the user can still approve it, and a new one afterwards. A Profile has at most one Waiting sign-in, which is one that the user has still to approve. Another method, a change of its server or a token ends it. A `finish` that is waiting goes on with what took its place, so there is no need to stop it before another `login`. Only a link for another server ends it, with `AUTH_REQUIRED`, since a command keeps the server that it started with.
- **`login` fails in the same two ways** when it cannot reach the server, and has then started nothing. So a sandbox whose proxy does not allow the sign-in server is reported with the status of the proxy, and no repeat helps.
- **How often `finish` asks** with `device` is what the server says, over all calls: every 5 seconds without an `interval`, and less often after a `slow_down` or a request that timed out.
- **No output holds the secrets of the sign-in**, the device code, the PKCE verifier and the code from the browser, with `--debug` neither. The link is for the user alone.
- **`finish` that is stopped while the server sends the tokens** answers at once, but its process ends only when they are stored, after 10 seconds at most. A process that is killed in that moment loses them, and the user has to approve again. An approval that came through the browser is stored first, so the next `finish` uses it when the server could not be reached. While another command changes the sign-in, storing it can take 30 seconds, and the process ends only after that too.

### With a token

```text
$ shop self auth login --profile live --token-file token.txt
{"ok":true,"data":{"profile":"live","server":"https://shop.example.com","account":{"id":"account_1","name":"Ana"}},"meta":{...,"profile":"live"}}
```

It checks only the form of the token. Whether it works shows in `account`, or in the next command. Tell users to pass a path, or a pipe from a secret manager. An agent that writes the token into a command or a heredoc has it in its transcript.

### What holds for every method

The commands act on [the Profile a command would use](settings.md#choose-the-profile), and never on a guess when there are several.

- **Without any Profile**, `login` creates `default` and stores the server in it, which `SHOP_URL` has to name then. A Profile that has no server of its own gets it too. Other Settings that come from variables are not stored.
- **Signing in again** replaces the sign-in, also with one of another account. The result names the new account. The old one is not ended at the server, because [the server may end the new one with it](https://www.rfc-editor.org/rfc/rfc7009.html#section-2.1). To be sure that nothing of it stays valid, run `logout` before `login`.
- **`logout`** asks the server to end the sign-in, when it has an address for that, and always removes it here. When the server did not confirm it, the result has the warning `REVOKE_FAILED`, which says why. A token that a person gave the CLI is only removed.
- **`self profile list`** shows the server and the account of each Profile, and [`self profile show`](settings.md#see-where-a-value-comes-from) what would sign a command in. No command prints a token.
- **`self profile delete`** ends and removes the sign-in in the same way, with the Profile.

The sign-in is kept in the folder `sign-ins` in the CLI's configuration folder, in a file that only the user can read (mode 0600, in a folder with 0700). Windows has no such modes: there the rights of the user's profile folder protect it. Every program that the user runs can read the file. When it holds something else, commands fail with `USER_ACTION_REQUIRED` and its path, and only `logout` and `self profile delete` take it away. The empty files in `sign-in-turns` beside it are locks, which let one command at a time change a sign-in. They stay, and nobody should delete them. The configuration folder has to be on a file system whose locks work, which some network shares are not.

## How long a sign-in lasts

An access token lives for minutes or hours, and a sign-in lives longer when the server gives a refresh token with it. The framework then renews the access token when it has expired or is about to, before it calls the factory, and again inside `token()` when a Run lasts longer than the token. You write nothing for it. A token that a person gave is never renewed, and neither is one from `SHOP_TOKEN`. One for which the server named no lifetime is renewed only [when the service refuses it](#when-the-service-refuses-the-token).

One command at a time changes the sign-in of a Profile. Several that start with an expired token cause one renewal, and all of them use the result. `login`, `logout`, `finish` and `self profile delete` wait for a renewal under way too. A `login` whose Profile is deleted while it waits fails with `NOT_FOUND` and stores nothing.

| Why there is no new token                                                     | The command answers                                                      | The sign-in                     |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------- |
| The server cannot be reached, or its answer was lost                          | `UNAVAILABLE` with `retry`                                               | Stays                           |
| A proxy refuses the way to it, or its certificate is not trusted              | `UNAVAILABLE` with `manual`. The message names what a person has to mend | Stays                           |
| Another command has not finished its change within 30 seconds                 | `UNAVAILABLE` with `retry`                                               | Stays                           |
| The sign-in cannot be written, as in a sandbox                                | `USER_ACTION_REQUIRED` with the path. The server was not asked           | Stays                           |
| The server has ended the sign-in                                              | `AUTH_REQUIRED`, with the `login` to run under `error.recovery.command`  | Its tokens are removed          |
| The same, and the file with the tokens cannot be removed                      | `USER_ACTION_REQUIRED` with the path                                     | Stays until the user removes it |
| The server does not take the `clientId` any more that was used for signing in | The same                                                                 | Stays until the next `login`    |
| The server gave no refresh token                                              | The same                                                                 | Stays until the next `login`    |

- **A token that is still live is used** in all of these cases but the one where the server has ended the sign-in. [One that the service refused](#when-the-service-refuses-the-token) is not used again.
- **The `outcome`** is `not_started` before the factory. When `token()` fails later and your code lets the error through, it is that of [the step the Run was in](#a-command-that-needs-no-account). When that is `unknown` and the command is not `natural`, the [strategy](failures.md) of an `AUTH_REQUIRED` is not `manual`, and the message names the `login` instead of `error.recovery.command`.
- **A renewal that was sent is finished.** A command that is stopped meanwhile, by `--timeout`, Ctrl+C or SIGTERM, answers as fast as always, but its process ends only when the new token is stored, after 10 seconds at most. Ctrl+C has no effect until then.

### When a process is killed

A server that renews a token usually makes the old refresh token worthless at that moment. A process that is killed outright between the answer of the server and the storing of it, with SIGKILL or `taskkill /F`, or because your code calls `process.exit()`, therefore loses the sign-in. So does an answer that is lost on its way. The next command is `AUTH_REQUIRED`, and the user has to approve again.

Whatever runs the CLI should therefore pass `--timeout`, or send SIGTERM and wait 10 seconds for the process to end before it kills it. On Windows [only `--timeout` helps](runs.md#ctrlc-and-sigterm). A process that was killed never blocks the next one.

The same happens to a copy of the configuration folder: the first of the two that renews ends the other. Sign in on each machine, and in each container, on its own.

## Without a sign-in

Every command then fails, with `--dry-run` too. When `login` would refuse [the server](#the-token-goes-to-one-server) too, the command gives the reason that `login` gives. Otherwise it names the `login` to run:

```text
$ shop order get order_7 --profile live
{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"A sign-in is needed, and the Profile 'live' has none","outcome":"not_started","recovery":{"strategy":"manual","command":"shop self auth login --profile live","argv":["shop","self","auth","login","--profile","live"]}},"meta":{...,"profile":"live"}}
```

Run the command and show the user the link that it returns. With `token` alone, do what the message says instead, which asks for a file with the token. When the command used no Profile, the message adds that the user can set `SHOP_TOKEN` for one call.

- **When:** after the input, `--yes` and the Settings, just before the factory. So wrong input is reported first, and nothing has started when the sign-in is missing.
- **The framework does not ask the service** whether the token is still good. It knows only when the token expires. When the service refuses it, [the client asks for another one](#when-the-service-refuses-the-token).
- `--help`, `--schema`, `--context`, `--version` and the commands under `self` need no sign-in.

You do not declare the codes: `--schema` lists `AUTH_REQUIRED` for every command, and `UNAVAILABLE` too with `browser` or `device`.

## The token goes to one server

A sign-in is for the server that the Profile named when the person signed in. When a command has another one, it fails before your code is called, so nothing is sent:

- **A variable such as `SHOP_URL` names another server than the Profile:** `USER_ACTION_REQUIRED`, and the message names the variable. `login` fails in the same way, and so does a command whose Profile has no sign-in yet. Use a Profile for each server.
- **The value in the Profile was changed:** `AUTH_REQUIRED`, so the person signs in to the new one. The same holds when the Profile has no server any more and a variable names one, and `login` then stores that one in the Profile.
- **Nothing names a server**, which can happen when the Setting is optional: `USER_ACTION_REQUIRED`, in `login` too.

The two are compared as they were written, before any `.transform()`. So `https://shop.example.com` and `https://shop.example.com/` count as different.

No token goes to an `http:` address either, except on the same machine (`localhost`, `127.0.0.1` or `[::1]`). That is `USER_ACTION_REQUIRED` too, in `login` and in every command. The framework can tell only when the Setting holds a whole URL. The same holds for the `issuer`, for every endpoint and for the link, and `login` checks them before it sends anything to them.

## A token for one call

The variable `<NAME>_TOKEN`, which is `SHOP_TOKEN` for the CLI `shop`, signs in the one call that it is set for, as CI needs it. The framework never stores it. Everywhere else a stored sign-in is better, since variables end up in logs and in every child process.

- **A command with it uses no Profile**, not the one of the project and not the only one there is. Its Settings come from variables and defaults, and `meta.profile` is `null`.
- **With a Profile that `--profile` or `SHOP_PROFILE` names as well**, the command fails with `USER_ACTION_REQUIRED`, and the message names both.
- **`login` and `finish` fail with `USER_ACTION_REQUIRED`** while it is set, before they read a file or ask the server, because no command would use what they store. `logout` and `self profile` work on what is stored, and `self profile show` says that the variable is in use.
- **An empty variable counts as unset.** One that holds a line break, or another character outside printable ASCII, is `AUTH_REQUIRED`, and the message says why.

`shop --context` lists it beside [the variables of the Settings](settings.md#how-agents-learn-the-variables).

## Use the token

Type the factory's parameter as `SignedInView<typeof settings>`, which is `HostView<typeof settings>` with `token()` added. `token()` returns a promise of the access token. After a 401, [`token({ refused })`](#when-the-service-refuses-the-token) returns a promise of a newer one. Hand the function itself to [the HTTP client](http.md) or to a client of your own, as [`createDeps`](dependencies.md) does, and let the client call it for each request. A factory that asks for `token()` on a CLI without `auth` is a type error.

Do not read the variable from `env` yourself.

What `--debug` prints of an error has `***` in place of the token, and of a refresh token that the framework got in that Run. What your code returns or prints itself is not covered.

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

The framework does not check the sign-in for it. So it talks to the server that `SHOP_URL` names, also when the Profile is signed in to another one, and `meta.profile` names the Profile that its other values came from. The Settings are checked all the same, and the factory still gets `token()`, which gives the token when there is one. Without one it rejects, so let the client send this request without asking for it.

When `token()` rejects, the HTTP client returns [a failure](http.md#failures) with the `outcome` `not_applied`. When it rejects in code of your own that lets the error through, the Run ends with `AUTH_REQUIRED`, with `USER_ACTION_REQUIRED` when [the server](#the-token-goes-to-one-server) is in the way, or with the code of [a renewal that failed](#how-long-a-sign-in-lasts), and with the `outcome` of [the step it was in](runs.md#what-happens-in-a-run): `not_started` in the factory, `not_applied` in a `plan` or on a `read` command, and `unknown` in the `run` of a `write`. To keep it that way:

- **Call `token()` before the `try`** that turns a failed request into a lost reply, as [`post`](dependencies.md#stop-requests-with-signal) does. Otherwise your client reports a network failure.
- **Keep the error as the `cause`** when you wrap it: `throw new Error("...", { cause: error })`. The framework finds it there, however deep, and in the `errors` of an `AggregateError`. An error that hides it is `INTERNAL`.

When your code catches the error and returns a `fail()` of its own, that counts.

## When the service refuses the token

A service can answer with 401 although the token looks live, because it was revoked or the clock is wrong. [The HTTP client](http.md#after-a-401) then gets another token by itself and sends the request once more, and `httpFail` says what is left to do when that does not help. You write nothing for it.

With an SDK, or a request that the client does not send, do the same in your own code:

1. When the answer is a 401, call `token({ refused })` with the token that the request was sent with.
2. Send the request once more with the token that you get. A 401 [changed nothing](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.2), so this is safe for a write too.
3. When that is a 401 as well, return a `fail()` as below. When `token({ refused })` rejects, let the error through, so that the Run ends with the code in the table. On a `write` its `outcome` is `unknown`, although nothing was changed. A `fail()` in its place can say `not_applied`, but your code cannot tell which code is right. When the command has already changed something, catch the error all the same and return a `fail()` that is `partial` and names it. The caller would not learn what was made otherwise, and could make it twice.

An SDK that calls a function of yours after a 401 can do the first two by itself, when that function calls `token({ refused })`.

`token({ refused })` gives the token that another command has stored meanwhile, or renews it. From then on `token()` gives the new one too, and the refused one never again in that Run. When the Run already holds another one than you name, you get that. At most one renewal in a Run comes from a refused token, and requests that are refused at the same time share it. When there is no other token, it rejects as [`token()` does without a sign-in](#a-command-that-needs-no-account):

| Why there is no other token                                             | Code                                 |
| ----------------------------------------------------------------------- | ------------------------------------ |
| The renewed token was refused too                                       | `AUTH_REQUIRED`                      |
| It came from `SHOP_TOKEN`, a person gave it, or it has no refresh token | `AUTH_REQUIRED`, and nothing is sent |
| The server that renews it did not answer, or cannot be reached          | `UNAVAILABLE`                        |
| Any other reason [why a renewal fails](#how-long-a-sign-in-lasts)       | The one in that table                |

The framework keeps a refused sign-in, since the refusal may have another reason, unless the server that renews it says that it has ended. A new `login` replaces it.

In code of your own, return `fail("AUTH_REQUIRED", { message })` when the second token is refused too, and list the code in the command's `errors`. `--schema` lists it either way, but the type of `fail()` follows what the command declares.

Say only what happened in `message`, as the error of `token()` does. The framework adds how to sign in again, for a handler, a `plan` and the factory:

```text
{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"The shop does not accept the token","outcome":"not_applied","recovery":{"strategy":"manual","command":"shop self auth login --profile live","argv":["shop","self","auth","login","--profile","live"]}},"meta":{...,"profile":"live"}}
```

- **With `SHOP_TOKEN`** there is no command, since a sign-in would not change the variable. The message ends with "The token came from SHOP_TOKEN, so ask the user to set that variable to another one".
- **On a CLI with `token` alone** the message also asks for a file with the token.
- **A `command` of your own stays**, and so does a [strategy](failures.md#recovery) other than `manual`, such as `reconcile` after a `partial` change. The message then says "Run 'shop self auth login --profile live' and show the user the link that it returns".
- **When the command used no Profile**, the message ends with "The user can also set SHOP_TOKEN for one call".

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

The tests in [testing.md](testing.md) run with `SHOP_TOKEN`. To test with a stored sign-in, let a Run of the client sign in first, with `--token-file -` and the token as [`stdin`](testing.md), and without `SHOP_TOKEN` in `env`: the Runs of one client share what they store. To test what your client sends, leave `deps` out and let `SHOP_URL` name a server that the test starts.

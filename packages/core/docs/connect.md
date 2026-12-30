---
title: Connect the CLI to its service
description: Read the service's address from the environment, make one HTTP client from it, and give it to every command as deps. You do this once.
---

# Connect the CLI to its service

Four files give every command a client for your HTTP service. The user sets `SHOP_URL`, and [signs in](accounts.md) when the service needs it.

```ts
// src/settings.ts
import { z } from "zod";

export const settings = {
  url: z
    .url({ protocol: /^https?$/u, error: "Expected an http or https URL" })
    .describe("The address of the shop, such as https://shop.example.com"),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .max(120_000)
    .default(10_000)
    .describe("How long to wait for a reply, in milliseconds"),
};
```

```ts
// src/service.ts
import type { SignedInView } from "@aclx/core";
import { createHttpClient, type HttpClient } from "@aclx/core/http";

import type { settings } from "./settings.js";

type ServiceView = Pick<SignedInView<typeof settings>, "settings" | "token" | "signal">;

export function createService({
  settings: { url, timeoutMs },
  token,
  signal,
}: ServiceView): HttpClient {
  return createHttpClient({ service: "the shop", url, token, timeoutMs, signal });
}
```

```ts
// src/deps.ts
import type { SignedInView } from "@aclx/core";

import { createService } from "./service.js";
import type { settings } from "./settings.js";

export default function createDeps(view: SignedInView<typeof settings>) {
  return { service: createService(view) };
}

export type AppDeps = Awaited<ReturnType<typeof createDeps>>;
```

```ts
// src/cli.ts
import { defineCli, defineGroup } from "@aclx/core";

import { order } from "./commands/order/group.js";
import type { AppDeps } from "./deps.js";
import { settings } from "./settings.js";

export const cli = defineCli({
  name: "shop",
  settings,
  auth: {
    server: "url",
    methods: ["browser", "device", "token"],
    load: async () => import("./auth.js"),
  },
  deps: { load: async () => import("./deps.js") },
  commands: {
    order,
    coupon: defineGroup({
      description: "Manage coupons",
      commands: { purge: async () => import("./commands/coupon/purge.js") },
    }),
    product: defineGroup({
      description: "Manage products",
      commands: { manual: async () => import("./commands/product/manual.js") },
    }),
  },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
    deps: AppDeps;
  }
}
```

A handler then has `deps.service`, as in [http.md](http.md). `Register` gives every handler the type of `deps`. It is global, so keep one CLI in a package.

**For a service without accounts**, leave out `auth` and `token`, and write `HostView` for `SignedInView`.

## Settings

A **Setting** says where and how your CLI works. The framework takes it from an environment variable or from [a Profile](accounts.md), a set of values that the user keeps under a name. It checks the value, and gives it to the factory and not to handlers.

- **The variable** is named after the CLI and the key: `timeoutMs` of the CLI `shop` is read from `SHOP_TIMEOUT_MS`. An empty one counts as unset. A variable wins over the Profile, and the Profile over the default.
- **The schema** is that of one text, number or boolean. The framework converts the text, so use no `z.coerce`. Give an optional Setting a `.default()` or `.optional()`.
- **`.describe()`** says what the value has to be. The caller reads it when the value is missing.
- **A Setting has no flag.** When one call has to use another value, declare an input field for it.
- **Keep secrets out**, since the framework shows the values and stores them as they are. The access token of an account is [a sign-in](accounts.md). The factory reads any other secret from `env`.

`shop --context` lists every variable, and whether it is required. One that is missing or wrong fails every command, before your code is called:

```text
$ SHOP_TIMEOUT_MS=soon shop order get order_7
{"ok":false,"error":{"code":"USER_ACTION_REQUIRED","message":"SHOP_URL is not set (expected: The address of the shop, such as https://shop.example.com); SHOP_TIMEOUT_MS is wrong: Expected a number, got 'soon' (expected: How long to wait for a reply, in milliseconds). Ask the user to correct the environment, or to give the value to 'shop self profile set <profile>' instead","outcome":"not_started","recovery":{"strategy":"manual"}},"meta":{...}}
```

**When only environment variables may count, declare no Settings.** Every CLI with Settings reads Profiles too, and that cannot be turned off. Type the parameter of the factory as `HostView`, check its `env` there, and return [`fail("USER_ACTION_REQUIRED", { message })`](#the-factory) for a variable that is missing or wrong.

## The client

- **`service`** is the service's name as it reads inside a sentence: `the shop`, `GitHub`.
- **`url`** is the http or https address that every path is added to, and may have a path of its own. Credentials, a query or a fragment throw.
- **`token`** is sent as `Authorization: Bearer`. Pass the `token` of the factory itself and not a function around it, since the client calls it again after a 401.
- **`headers`** go with every request, such as an API key or a `User-Agent`. A `content-type` here replaces the `application/json` of a JSON body.
- **`timeoutMs`** is how long one request may take in all, with its reply, an upload and every time it is sent again. It holds for every request of the client, so return a second client from the factory, with a longer one, for commands that send or fetch large files.
- **`signal`** is that of the factory. It ends the request when [the Run is stopped](long-work.md#when-the-run-is-stopped).
- **`readError`** is for a service whose [errors have a form of their own](#errors-in-a-form-of-their-own).
- **`notAppliedStatuses`** lists server errors, such as `[503]`, after which the documentation of the service promises that it changed nothing.

For an SDK or a database, see [own-client.md](own-client.md).

### Errors in a form of their own

The client reads the name and the message of an error from a problem document ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)). For any other form, give it a `readError`. It gets the bytes and the headers, and returns a `name` and a `message`, each of them optional. A request then lists `refusals: ["out_of_stock"]`. For a service that refuses with an empty body, pass `readError: () => ({})`.

```ts
// src/errors.ts
import { z } from "zod";

const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export function readError(body: Uint8Array): { readonly name: string; readonly message: string } {
  const { error } = errorSchema.parse(JSON.parse(new TextDecoder().decode(body)));
  return { name: error.code, message: error.message };
}
```

## The factory

The **Dependencies** are what handlers work through, and the default export of `deps.ts` is the factory that builds them. It runs once in each Run that reaches a handler, with `--dry-run` too, and not for `--help`, for wrong input or without `--yes`.

- **It gets** `settings`, `token` and `signal`, and also `env`, `cwd`, `warn`, and `dirs`, the folders for the CLI's own configuration and cache. Bind no variable named `settings` in its parameter, since `typeof settings` in the type would then mean that variable. Create a folder of `dirs` before you write to it, and never delete `dirs.config` or a file in it that is not yours: the framework keeps the Profiles and the sign-ins there.
- **It may be `async`**, and may return `fail()` with a code that the CLI lists beside `load`, as in `deps: { errors: ["USER_ACTION_REQUIRED"], load }`. When it throws, the Run ends with `INTERNAL`.
- **To close something after the handler**, such as a database, give the object it returns a `[Symbol.asyncDispose]` method. The framework awaits it.
- **Read the environment here** and not in a handler, since a [test](testing.md) passes an environment of its own.

## Behind a proxy

A CLI uses the proxy that `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` name, in upper or lower case, and you declare nothing for it. That covers the sign-in, every `fetch`, and what your code sends with Node's `http` and `https`. Requests to `localhost`, `127.0.0.1` and `[::1]` never go through it. An address that does not start with `http://` or `https://` is `USER_ACTION_REQUIRED`.

A proxy replaces a global agent or dispatcher that your code has set before `run(cli)`. Set yours in the module of the factory, which loads later.

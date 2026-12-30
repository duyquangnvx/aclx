---
title: Declare the CLI's settings
description: Read values such as a service's address from environment variables or from a Profile that keeps them under a name, checked and typed.
---

# Declare the CLI's settings

A **Setting** says where and how your CLI works, such as the address of a service or how long to wait for it. Declare it with a zod schema. The framework takes it from an environment variable or from [a Profile](#keep-values-in-a-profile), checks it, and gives it to [the Dependencies factory](dependencies.md).

Every CLI with Settings reads Profiles too, and that cannot be turned off. When only environment variables may count, declare no Settings and read `env` in the factory.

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

Pass it to `defineCli({ settings })`, as [the CLI of these examples](dependencies.md) does. The factory gets `settings` as `{ url: string; timeoutMs: number }`. A handler does not get the Settings, so let the factory build what handlers need from them.

- **The variable** is named after the CLI and the key: `timeoutMs` of the CLI `shop` is read from `SHOP_TIMEOUT_MS`. An empty one counts as unset.
- **The schema** is that of one text, number or boolean. The framework converts the text, so use no `z.coerce`. Give an optional Setting a `.default()` or `.optional()`.
- **`.describe()`** says what the value has to be. The caller reads it when the value is missing.
- **A Setting has no flag.** When one call has to use another value, declare an input field for it.
- **Keep secrets out**, since the framework shows the values and stores them as they are. The access token of an account is [a sign-in](signing-in.md). The factory reads any other secret from `env`.

A Setting that is missing or wrong fails every command, after its input was checked and before your code is called:

```text
$ SHOP_TIMEOUT_MS=soon shop order get order_7
{"ok":false,"error":{"code":"USER_ACTION_REQUIRED","message":"SHOP_URL is not set (expected: The address of the shop, such as https://shop.example.com); SHOP_TIMEOUT_MS is wrong: Expected a number, got 'soon' (expected: How long to wait for a reply, in milliseconds). Ask the user to correct the environment, or to give the value to 'shop self profile set <profile>' instead","outcome":"not_started","recovery":{"strategy":"manual"}},"meta":{...}}
```

`shop --context` lists every variable, with its description and whether it is required.

## Keep values in a Profile

A **Profile** holds values for the Settings, and [the sign-in](signing-in.md) to the service, under one name on the user's machine. A user of two servers has a Profile for each. Every CLI with Settings has these commands, and you write nothing for them:

| Command                              | What it does                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| `shop self profile set <profile>`    | Creates the Profile, or changes the values given. It has a flag for each Setting |
| `shop self profile list`             | Lists the Profiles with their values, and the account each is signed in to       |
| `shop self profile show`             | Shows the Profile a command would use, and where each value comes from           |
| `shop self profile bind <profile>`   | Uses the Profile for every command in this project                               |
| `shop self profile unbind`           | Removes what `bind` set for this project                                         |
| `shop self profile delete <profile>` | Removes the Profile and its sign-in; needs `--yes`                               |

```text
$ shop self profile set live --url https://shop.example.com
{"ok":true,"data":{"profile":"live","created":true,"settings":{"url":"https://shop.example.com"}},"meta":{...}}
```

A variable wins over the value in the Profile, and the Profile over the default.

### Choose the Profile

A command uses the first of these:

1. The Profile that `--profile` names. Every command takes the flag.
2. The Profile that `<BIN>_PROFILE` names, such as `SHOP_PROFILE`.
3. The Profile of the project that the working directory is in, set with `bind`.
4. The only Profile there is.

With several and no choice, the command fails with `AMBIGUOUS` and names them. A name that does not exist is `NOT_FOUND`. A command that [a token in the environment](signing-in.md#a-token-for-one-call) signs in uses none.

`meta.profile` in the Envelope is the Profile that the Run used, or `null`. A command that [`next`](failures.md#recovery) suggests carries `--profile` with it, so your handler does nothing for it.

No file in a project changes a Setting or the Profile, not a `.env` either. Whoever writes to a repository could otherwise send the user's token to a server of their own. The files are in the CLI's configuration folder, which `<BIN>_CONFIG_DIR` moves.

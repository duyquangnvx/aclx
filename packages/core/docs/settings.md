---
title: Declare the CLI's settings
description: Read values such as a service's address from environment variables, checked and typed, and tell agents which variables there are.
---

# Declare the CLI's settings

A **Setting** says where and how your CLI works, such as the address of a service or how long to wait for it. Declare it with a zod schema. The framework reads it from an environment variable, checks it, and gives it to [the Dependencies factory](dependencies.md).

```ts
// src/settings.ts
import { z } from "zod";

export const settings = {
  url: z.url().describe("The address of the shop, such as https://shop.example.com"),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .default(10_000)
    .describe("How long to wait for a reply, in milliseconds"),
};
```

Pass it to `defineCli({ settings })`, as [the CLI of these examples](dependencies.md) does. Its factory takes a `HostView<typeof settings>`, or a [`SignedInView<typeof settings>`](signing-in.md#use-the-token) when the CLI declares `auth`. In both, `settings` is `{ url: string; timeoutMs: number }`.

## The variable of a Setting

The name of the CLI and the key make the name of the variable: `timeoutMs` of the CLI `shop` is read from `SHOP_TIMEOUT_MS`.

- **The schema** is that of one text, number or boolean: `z.string()`, `z.url()`, `z.enum([...])`, `z.number()`, `z.boolean()`. The text is converted [as the value of a flag is](commands.md#input), so use no `z.coerce`. A boolean is `true` or `false`. `.transform()` may change the value afterwards.
- **An empty variable counts as unset.** The Setting then has its `.default()`, or is `undefined` with `.optional()`. Without either it is required.
- **The key** follows the rules for [the key of a flag](commands.md#input). `token`, `profile`, `workspace`, `configDir` and `cacheDir` are refused too, because the framework owns the variables they would have.

A Setting has no flag and never fills an input field. When one call has to use another value, declare an input field for it. A handler does not get the Settings either: let the factory build what handlers need from them.

Keep secrets out of the Settings, since the framework may show their values. The access token of an account is a [sign-in](signing-in.md). The factory reads any other secret from `env`.

## When a Setting is missing or wrong

The framework checks the Settings after the input and `--yes`, before [the sign-in](signing-in.md) and the Dependencies. A command then fails with `USER_ACTION_REQUIRED` and the `outcome` `not_started`. The message names every variable that is missing or wrong:

```text
$ SHOP_TIMEOUT_MS=soon shop order get order_7
{"ok":false,"error":{"code":"USER_ACTION_REQUIRED","message":"SHOP_URL is not set (expected: The address of the shop, such as https://shop.example.com); SHOP_TIMEOUT_MS is wrong: Expected a number, got 'soon' (expected: How long to wait for a reply, in milliseconds). Ask the user to correct the environment","outcome":"not_started","recovery":{"strategy":"manual"}},"meta":{...}}
```

The text after `expected:` is the `.describe()` of the Setting, so say there what the value has to be. You do not declare the code: `--schema` lists it for every command of a CLI with Settings.

`--help`, `--schema`, `--context`, `--version` and the commands under `self` work whatever the variables hold.

## How agents learn the variables

`shop --context` lists each variable under `data.environment`, without its value, and that of [the token](signing-in.md) with them:

```text
"environment":{"SHOP_URL":{"description":"The address of the shop, such as https://shop.example.com","required":true},"SHOP_TIMEOUT_MS":{"description":"How long to wait for a reply, in milliseconds","required":false},"SHOP_TOKEN":{"description":"The access token that signs a call in","required":true}}
```

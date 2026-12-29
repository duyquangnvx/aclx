---
title: Declare the CLI's settings
description: Read values such as a service's address from environment variables or from a Profile that keeps them under a name, checked and typed, and see where each one came from.
---

# Declare the CLI's settings

A **Setting** says where and how your CLI works, such as the address of a service or how long to wait for it. Declare it with a zod schema. The framework takes it from an environment variable or from [a Profile](#keep-values-in-a-profile), checks it, and gives it to [the Dependencies factory](dependencies.md).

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

`z.url()` alone also takes `ftp:` and `mailto:`. [The HTTP client](http.md#the-client) refuses those, and an address with credentials, a query or a fragment.

Pass it to `defineCli({ settings })`, as [the CLI of these examples](dependencies.md) does. Its factory takes a `HostView<typeof settings>`, or a [`SignedInView<typeof settings>`](signing-in.md#use-the-token) when the CLI declares `auth`. In both, `settings` is `{ url: string; timeoutMs: number }`.

## The variable of a Setting

The name of the CLI and the key make the name of the variable: `timeoutMs` of the CLI `shop` is read from `SHOP_TIMEOUT_MS`.

- **The schema** is that of one text, number or boolean: `z.string()`, `z.url()`, `z.enum([...])`, `z.number()`, `z.boolean()`. The text is converted [as the value of a flag is](commands.md#input), so use no `z.coerce`. A boolean is `true` or `false`. `.transform()` may change the value afterwards.
- **An empty variable counts as unset.** The value then comes from the Profile, or else it is the Setting's `.default()`, or `undefined` with `.optional()`. Without any of these the Setting is missing.
- **The key** follows the rules for [the key of a flag](commands.md#input). `token`, `profile`, `workspace`, `configDir` and `cacheDir` are refused too, because the framework owns the variables they would have.

A Setting has no flag and never fills an input field. When one call has to use another value, declare an input field for it. A handler does not get the Settings either: let the factory build what handlers need from them.

Keep secrets out of the Settings, since the framework shows their values and writes them to a file as they are. The access token of an account is a [sign-in](signing-in.md). The factory reads any other secret from `env`.

## Keep values in a Profile

A **Profile** holds values for the Settings, and [the sign-in](signing-in.md#sign-in-and-out) to the service, under one name on the user's machine. A user of two servers has a Profile for each. Every CLI with Settings has these commands, and you write nothing for them:

| Command                              | What it does                                                                                    |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `shop self profile set <profile>`    | Creates the Profile, or changes the values given. It has a flag for each Setting                |
| `shop self profile list`             | Lists the Profiles with their values, and the account each is signed in to                      |
| `shop self profile show`             | Shows [the Profile a command would use](#see-where-a-value-comes-from), and each value's source |
| `shop self profile bind <profile>`   | Uses the Profile for [every command in this project](#choose-the-profile-of-a-project)          |
| `shop self profile unbind`           | Removes what `bind` set for this project                                                        |
| `shop self profile delete <profile>` | Removes the Profile and its sign-in; needs `--yes`                                              |

```text
$ shop self profile set live --url https://shop.example.com
{"ok":true,"data":{"profile":"live","created":true,"settings":{"url":"https://shop.example.com"}},"meta":{...}}
```

- **The name** has only lower-case letters, digits and `-`.
- **A value is checked** against the schema of its Setting before anything is written. A wrong one is `INVALID_INPUT`.
- **To remove a value**, give `null` in the Input document: `shop self profile set live --input - <<< '{"timeoutMs":null}'`.
- **The files** are in `profiles` and `projects` in the CLI's configuration folder, and only the user can read them. `<BIN>_CONFIG_DIR`, such as `SHOP_CONFIG_DIR`, moves the folder.

### Choose the Profile

A command uses the first of these:

1. The Profile that `--profile` names. Every command takes the flag, except `set`, `bind` and `delete`, whose argument names one.
2. The Profile that `<BIN>_PROFILE` names, such as `SHOP_PROFILE`.
3. [The Profile of the project](#choose-the-profile-of-a-project) that the working directory is in.
4. The only Profile there is.

A command that [a token in the environment](signing-in.md#a-token-for-one-call) signs in uses none of them.

Without any Profile the values come from variables and defaults. With several and no choice, the command fails with `AMBIGUOUS` and changes nothing. A name that does not exist is `NOT_FOUND`, and the message says where the name came from. Only `set` creates a Profile, and [`self auth login`](signing-in.md#sign-in-and-out) when there is none at all, so a mistyped name never does:

```text
$ shop order list
{"ok":false,"error":{"code":"AMBIGUOUS","message":"More than one Profile exists: live, staging. Name one with --profile","outcome":"not_started","recovery":{"strategy":"correct_input"},"details":{"candidates":["live","staging"]}},"meta":{...,"profile":null}}
$ shop order list --profile stagin
{"ok":false,"error":{"code":"NOT_FOUND","message":"No Profile is called 'stagin', which --profile names. There are: live, staging","outcome":"not_started","recovery":{"strategy":"none"}},"meta":{...,"profile":null}}
```

The commands `self profile list` and `unbind`, `self update-check` and those under `self skills` use no Profile, so none has to be chosen for them. A `--profile` with a name that does not exist fails there too. [`self profile show`](#see-where-a-value-comes-from) reports it instead, and why none could be chosen.

There is no command that switches to a Profile for the calls after it, because another terminal or agent on the machine would switch too.

### Choose the Profile of a project

A user sets the Profile of a project once with `self profile bind`. Every command in that project then uses it, from any subfolder, unless `--profile` or the variable names another:

```text
$ shop self profile bind staging
{"ok":true,"data":{"profile":"staging","project":"/home/ana/web"},"meta":{...,"profile":null}}
```

- **The project** is the git root above the working directory, or else the working directory itself. `<BIN>_WORKSPACE` names another folder, as it does for [the files that commands write](files.md).
- **The choice is stored with the Profiles**, under the path of the project, and nothing is written into the project. So run `bind` again after the project has moved, and in each new git worktree.
- **`unbind`** removes the choice. Without one it changes nothing, and `removed` in its result is `false`.
- **`delete`** leaves the choice of every project that uses the Profile, and gives their number as `projectProfilesLeft`. A command there never turns to another Profile, not even to the only one left, and `self auth login` creates none. It fails with `NOT_FOUND` until the user runs `bind` or `unbind` there, or creates the Profile again with `set`. `--profile` and the variable still work. The warning `PROJECT_PROFILE_UNREADABLE` says that a file could not be read, so more projects may use the Profile.

No file in the project changes a Setting or the Profile, not a `.env` and not a configuration file either. Whoever writes to a repository could otherwise send the user's token to a server of their own.

### The Profile in the output

`meta.profile` in every Envelope of a CLI with Settings is the Profile the Run used. It is `null` when it used none, or failed before one was chosen. The message of `CONFIRMATION_REQUIRED` names the Profile as well. A command that [`next`](failures.md#recovery) suggests carries `--profile` with the same name, so your handler does nothing for it.

A CLI without Settings has no `meta.profile`, no `self profile`, and refuses `--profile`.

### See where a value comes from

A variable wins over the value in the Profile, and the Profile over the default. `self profile show` decides this with the code that a Run uses, and contacts no service:

```text
$ SHOP_TIMEOUT_MS=5000 shop self profile show --profile staging
{"ok":true,"data":{"profile":"staging","chosenBy":"flag","problem":null,"settings":{"url":{"value":"https://staging.shop.example.com","source":"profile","variable":"SHOP_URL","problem":null},"timeoutMs":{"value":5000,"source":"variable","variable":"SHOP_TIMEOUT_MS","problem":null}},"signIn":{"source":"profile","variable":"SHOP_TOKEN","server":"https://staging.shop.example.com","account":{"id":"account_1","name":"Ana"},"problem":null}},"meta":{...,"profile":"staging"}}
```

Each `value` is as it was written, before any `.transform()`. A `.default()` that comes after the transform was never written, so it is the value your factory gets, or `null` when that is no text, number or boolean.

`chosenBy` is `flag`, `variable`, `project` or `only`. `signIn` is there when the CLI declares `auth`: its `source` is `profile`, `variable` for the token in `SHOP_TOKEN`, or `null`, and its `problem` says why a command would not be signed in. It is `null` as a whole while no Profile can be chosen. When no Profile can be chosen, or a value is missing or wrong, `show` still answers and says so under `problem`.

## When a Setting is missing or wrong

The framework checks the Settings after the input and `--yes`, before [the sign-in](signing-in.md) and the Dependencies. A command then fails with `USER_ACTION_REQUIRED` and the `outcome` `not_started`. The message names every Setting that is missing or wrong, and the variable or the Profile that a wrong value came from:

```text
$ SHOP_TIMEOUT_MS=soon shop order get order_7
{"ok":false,"error":{"code":"USER_ACTION_REQUIRED","message":"SHOP_URL is not set (expected: The address of the shop, such as https://shop.example.com); SHOP_TIMEOUT_MS is wrong: Expected a number, got 'soon' (expected: How long to wait for a reply, in milliseconds). Ask the user to correct the environment, or to give the value to 'shop self profile set <profile>' instead","outcome":"not_started","recovery":{"strategy":"manual"}},"meta":{...}}
```

The text after `expected:` is the `.describe()` of the Setting, so say there what the value has to be. You declare neither this code nor `AMBIGUOUS` and `NOT_FOUND` for a Profile: `--schema` lists them for every command of a CLI with Settings.

The code is the same when the file of a Profile cannot be read or holds something else. The message has its path, and no command overwrites the file. Only `self profile delete`, or `unbind` for the file of a project, takes it away.

`--help`, `--schema`, `--context` and `--version` work whatever the variables and the files hold.

## How agents learn the variables

`shop --context` lists each variable under `data.environment`, without its value, and that of [the token](signing-in.md) with them. `required` says that the Setting has no default; a Profile can give the value too:

```text
"environment":{"SHOP_URL":{"description":"The address of the shop, such as https://shop.example.com","required":true},"SHOP_TIMEOUT_MS":{"description":"How long to wait for a reply, in milliseconds","required":false},"SHOP_PROFILE":{"description":"The Profile to use when --profile names none","required":false},"SHOP_TOKEN":{"description":"An access token that signs one call in, without a Profile","required":false}}
```

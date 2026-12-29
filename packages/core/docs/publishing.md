---
title: Publish a CLI
description: Give the CLI a binary, and ship docs, a changelog and skills that agents find through the CLI itself.
---

# Publish a CLI

An agent that has your CLI may have nothing else. What it needs to know travels in the CLI's own npm package.

## The binary

```json
{
  "name": "@acme/shop",
  "version": "1.4.0",
  "description": "Manage the orders and products of a shop",
  "type": "module",
  "bin": { "shop": "./dist/main.js" },
  "files": ["dist", "docs", "skills", "CHANGELOG.md"]
}
```

- Name the binary like the `name` in `defineCli`, which is the one that help and suggested commands show.
- Start `src/main.ts` with the line `#!/usr/bin/env node`.
- `--version` prints `version`, and the root `--help` shows `description`. Both come from the `package.json` nearest to the binary.

## Docs and changelog

`shop --context` tells an agent where to read more:

```text
$ shop --context
{"ok":true,"data":{"name":"shop","version":"1.4.0","docs":"/usr/lib/node_modules/@acme/shop/docs","changelog":"/usr/lib/node_modules/@acme/shop/CHANGELOG.md","environment":{"SHOP_URL":{"description":"The address of the shop, such as https://shop.example.com","required":true},"SHOP_TIMEOUT_MS":{"description":"How long to wait for a reply, in milliseconds","required":false},"SHOP_PROFILE":{"description":"The Profile to use when --profile names none","required":false},"SHOP_TOKEN":{"description":"An access token that signs one call in, without a Profile","required":false}},"app":null},"meta":{"durationMs":1,"warnings":[]}}
```

It finds the folder `docs/` and the file `CHANGELOG.md` at the root of the package by itself. Set `docs` or `changelog` in `defineCli` to a path such as `"./manual"` when they are elsewhere, or to `false` when agents should not get them.

`context: () => ({ ... })` in `defineCli` adds facts of your own under `app`, such as a variable that the Dependencies factory reads from `env` itself. It runs without the Settings and the Dependencies. It may not return the key `environment`, where the framework lists [the variables of the Settings and the token](settings.md#how-agents-learn-the-variables): that is a type error, and at runtime `app` is `null` with a `CONTEXT_FAILED` warning, which `checkCli` reports.

## Skills

A skill teaches an agent when and how to use the CLI. Put each one in `skills/<name>/SKILL.md`, with a `name` and a `description` in its frontmatter:

```md
---
name: shop-orders
description: Look up and refund orders of the shop with the `shop` CLI. Use when a task names an order or a refund.
---

# Orders

{{context}}

Read an order before you refund it. `refunds.md`, in the folder that `data.docs` names, says what a partial refund does.
```

Both fields follow the [Agent Skills specification](https://agentskills.io/specification), and a skill that breaks its rules cannot be installed:

- `name` is the name of the folder: 1 to 64 lowercase letters, digits and hyphens, with no hyphen at the start or end and no two in a row.
- `description` has 1 to 1024 characters, and not only spaces. Say what the skill does and when to use it: an agent chooses a skill by this text.

The user installs them with `shop self skills install`, which copies them to where agents look for skills, in the home directory, or in the project with `--project`. In each copy, the line `{{context}}` becomes one that shows the agent the output of `shop --context`, or tells it to run that. When `shop` is not on the agent's `PATH`, the line says to install it with `npm install -g` and the `name` in your `package.json`. It leaves out the command when the package is `private` or has no name, because the name may then belong to someone else on npm. `shop self skills status` shows which copies are out of date, and `uninstall` removes them. Every CLI has these commands.

## Before a release

Let [`checkCli`](testing.md#check-the-whole-cli) pass. Of what you ship, it finds a `docs`, `changelog` or `skills` path that you set in `defineCli` and that does not exist, and every skill that cannot be installed. Look at the rest with the built CLI:

```sh
node dist/main.js --context
npm pack --dry-run
```

- `--context` says `null` for docs or a changelog it did not find.
- `npm pack --dry-run` lists the files of the package. `checkCli` and `--context` read the working copy, so make sure that `docs`, `skills` and `CHANGELOG.md` are in this list as well.

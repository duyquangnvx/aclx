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
{"ok":true,"data":{"name":"shop","version":"1.4.0","docs":"/usr/lib/node_modules/@acme/shop/docs","changelog":"/usr/lib/node_modules/@acme/shop/CHANGELOG.md","app":null},"meta":{"durationMs":1,"warnings":[]}}
```

It finds the folder `docs/` and the file `CHANGELOG.md` at the root of the package by itself. Set `docs` or `changelog` in `defineCli` to a path such as `"./manual"` when they are elsewhere, or to `false` when agents should not get them.

`context: () => ({ ... })` in `defineCli` adds facts of your own under `app`, such as the environment variables the CLI reads. It runs without the Dependencies.

## Skills

A skill teaches an agent when and how to use the CLI. Put each one in `skills/<name>/SKILL.md`, with that `name` in its frontmatter:

```md
---
name: shop-orders
description: Look up and refund orders of the shop with the `shop` CLI. Use when a task names an order or a refund.
---

# Orders

{{context}}

Read an order before you refund it.
```

The user installs them with `shop self skills install`, which copies them to where agents look for skills, in the home directory, or in the project with `--project`. In each copy, the line `{{context}}` becomes one that shows the agent the output of `shop --context`, or tells it to run that. `shop self skills status` shows which copies are out of date, and `uninstall` removes them. Every CLI has these commands.

## Before a release

Let [`checkCli`](testing.md#check-the-whole-cli) pass: it also finds declared docs that are missing. It looks at the working copy, so check with `npm pack --dry-run` that the package holds the same files.

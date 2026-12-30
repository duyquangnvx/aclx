---
title: Publish a CLI
description: Give the CLI a binary, ship docs, a changelog and skills that agents find through the CLI itself, and say how it is installed and upgraded.
---

# Publish a CLI

An agent that has your CLI may have nothing else. What it needs to know travels in the CLI's own npm package.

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
- `--version` prints `version`, and the root `--help` shows `description`.

## Docs and changelog

The folder `docs/` and the file `CHANGELOG.md` at the root of the package are found without a declaration. `shop --context` tells an agent where they are:

```text
$ shop --context
{"ok":true,"data":{"name":"shop","version":"1.4.0","docs":"/usr/lib/node_modules/@acme/shop/docs","changelog":"/usr/lib/node_modules/@acme/shop/CHANGELOG.md","environment":{"SHOP_URL":{"description":"The address of the shop, such as https://shop.example.com","required":true},...},"app":null},"meta":{...}}
```

- Set `docs` or `changelog` in `defineCli` to a path such as `"./manual"` when they are elsewhere, or to `false` when agents should not get them.
- `context: () => ({ ... })` in `defineCli` adds facts of your own under `app`.

**Keep the docs short.** `--help` and `--schema` already describe every command. Write down what they cannot say: how several commands make up a task, and how to go on after one that stopped halfway.

## Skills

A skill teaches an agent when and how to use the CLI. Put each one in `skills/<name>/SKILL.md`:

```md
---
name: shop-orders
description: Look up and refund orders of the shop with the `shop` CLI. Use when a task names an order or a refund.
---

# Orders

{{context}}

Read an order before you refund it. `refunds.md`, in the folder that `data.docs` names, says what a partial refund does.
```

- **`name`** is the name of the folder: 1 to 64 lowercase letters, digits and single hyphens.
- **`description`** has 1 to 1024 characters. Say what the skill does and when to use it, since an agent chooses a skill by this text.
- **`{{context}}`** becomes a line that shows the agent the output of `shop --context`, and says how to install the CLI when it is missing.

The user installs them with `shop self skills install`, which copies them to where agents look for skills, in the home directory, or in the project with `--project`. `shop self skills status` shows which copies are out of date, and `uninstall` removes them.

## Install and upgrade

Put this in the README of your CLI, without the second line if it ships no skills:

```sh
npm install -g @acme/shop
shop self skills install
```

An agent that wants a newer version runs `shop self update-check`, which every CLI has. It changes nothing, and says which commands to run:

```text
$ shop self update-check
{"ok":true,"data":{"current":"1.4.0","latest":"1.5.0","upToDate":false,"commands":["npm install -g --prefix /home/ana/.nvm/versions/node/v24.21.0 @acme/shop@1.5.0","shop self skills install"],"reason":null},"meta":{...}}
```

`reason` says why there is no command although a newer version is out: this copy is not a global one of npm. The agent then installs `latest` the way the copy was installed.

**When the package is not on npm's default registry**, set `publishConfig.registry` in `package.json`. The question, the install command and the line in an installed skill then name it. When your users install from another address than the one you publish to, such as a mirror, name that one in `defineCli`: `installRegistry: "https://npm.example.com/"`. Either is a plain `https://` or `http://` address, without a user, a password or a query.

## Before a release

1. Let [`checkCli`](testing.md#check-the-whole-cli) pass. It finds a skill that cannot be installed, a `docs`, `changelog` or `skills` path in `defineCli` that does not exist, and a registry that cannot be used.
2. Run `npm pack --dry-run` and make sure that `docs`, `skills` and `CHANGELOG.md` are in the list.

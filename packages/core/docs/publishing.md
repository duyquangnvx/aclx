---
title: Publish a CLI
description: Give the CLI a binary, ship docs, a changelog and skills that agents find through the CLI itself, and say how it is installed and upgraded.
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

The user installs them with `shop self skills install`, which copies them to where agents look for skills, in the home directory, or in the project with `--project`. In each copy, the line `{{context}}` becomes one that shows the agent the output of `shop --context`, or tells it to run that. When `shop` is not on the agent's `PATH`, the line says to install it with `npm install -g` and the `name` in your `package.json`, from the [registry that your users install from](#install-and-upgrade). It leaves out the command when the package is `private`, has no name, or names a registry that cannot be used, because the name may then belong to someone else on npm. `shop self skills status` shows which copies are out of date, and `uninstall` removes them. Every CLI has these commands.

## Install and upgrade

There is one way to install a CLI. Put it in the README of yours, without the second line if it ships no skills:

```sh
npm install -g @acme/shop
shop self skills install
```

An agent that wants a newer version runs `shop self update-check`, which every CLI has. It changes nothing, and says which commands to run:

```text
$ shop self update-check
{"ok":true,"data":{"current":"1.4.0","latest":"1.5.0","upToDate":false,"commands":["npm install -g --prefix /home/ana/.nvm/versions/node/v24.21.0 @acme/shop@1.5.0","shop self skills install"],"reason":null},"meta":{...}}
```

- **`commands`** are to be run in this order, up to the first one that fails. The framework never runs them, so the user sees the `npm install -g` and can refuse it. When the user's npm has a `min-release-age`, npm refuses the install with `ETARGET` until the version is old enough, and the agent leaves that setting alone.
- **`upToDate`** is `true`, and `commands` is empty, when the registry has nothing newer under the tag `latest`.
- **`reason`** says why there is no command although a newer version is out: this copy is not a global one of npm. It came from pnpm, Volta, Homebrew or `npx`, belongs to a project, or is a linked checkout. The agent then installs `latest` the way the copy was installed.

The question goes through the npm that ships with the running Node, so it uses the same `.npmrc`, registry, token and proxy as the install. If your package is not on the registry that npm uses by default, set `publishConfig.registry` in `package.json`: the question, the install command and the line in an installed skill then name it, for the scope when the package has one. When your users install from another address, such as a mirror, [name that one](#install-from-another-registry). Give a plain `https://` or `http://` address, without a user, a password or a query. Any other is not used: `self update-check` then fails with `NOT_FOUND`, the skill gives no install command, and [`checkCli`](testing.md#check-the-whole-cli) reports it. The default registry of npm is never named, so that a mirror in the user's `.npmrc` still works.

| Failure                | When                                                                                                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNAVAILABLE`          | The registry cannot be reached, does not answer in time, or answers 429 or 5xx                                                                                                                                                                      |
| `NOT_FOUND`            | The registry does not know the package, which also happens to someone who is not signed in to a private one, or has no version tagged `latest`. Or `package.json` says `"private": true`, or lacks a name, a version or a registry that can be used |
| `USER_ACTION_REQUIRED` | The running Node has no npm beside it, or npm needs another configuration or sign-in, as after a 401 or with `offline=true`                                                                                                                         |

### Install from another registry

Some packages are published to one registry and installed from another, such as a mirror or a proxy in front of the first. `publishConfig` has to stay the address that `npm publish` uses, so name the other one in `defineCli`, such as `installRegistry: "https://npm.example.com/"`.

The question of `self update-check`, its install command and the line in an installed skill then use this address, and `publishConfig` is not read for them. It follows the same rules, but `defineCli` throws a `TypeError` for an address that cannot be used. Leave `installRegistry` out when both addresses are the same.

A mirror may show a new release some minutes late. Until then `self update-check` answers with the version before it as the latest, which is also the one that an install would get.

## Before a release

Let [`checkCli`](testing.md#check-the-whole-cli) pass. Of what you ship, it finds a `docs`, `changelog` or `skills` path that you set in `defineCli` and that does not exist, every skill that cannot be installed, and a `publishConfig.registry` that cannot be used. Look at the rest with the built CLI:

```sh
node dist/main.js --context
npm pack --dry-run
```

- `--context` says `null` for docs or a changelog it did not find.
- `npm pack --dry-run` lists the files of the package. `checkCli` and `--context` read the working copy, so make sure that `docs`, `skills` and `CHANGELOG.md` are in this list as well.

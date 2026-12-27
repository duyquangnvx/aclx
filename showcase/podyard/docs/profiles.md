---
title: Use several Podcast services
description: Keep the address and the sign-in of each Podcast service in a Profile, name one with --profile, and see which one a command used.
---

# Use several Podcast services

A **Profile** keeps the address of one Podcast service, and how long to wait for it, under a name. With one, nobody has to set `PODYARD_URL`:

```sh
podyard self profile set live --url https://podcasts.example.com
podyard self profile set staging --url https://staging.podcasts.example.com --timeout-ms 60000
```

Run `set` again to change a value. The values you do not give stay as they are. `podyard self profile list` shows every Profile, and `podyard self profile delete staging --yes` removes one.

A Profile also holds the sign-in to its service, which `podyard self auth login --profile staging` stores. [Sign in](signing-in.md) explains it. A command with `PODYARD_TOKEN` uses no Profile.

## Choose one

Name the Profile on the command:

```sh
podyard show list --profile staging
```

Without `--profile`, the command uses the Profile that `PODYARD_PROFILE` names, or else the one of [the project](#choose-one-for-a-project), or else the only one there is. With several and no name it changes nothing and fails with `AMBIGUOUS`, and `error.details.candidates` holds the names. If you are an agent and the user did not say which one, ask before you change anything: a wrong one means the wrong account.

`meta.profile` in every result is the Profile that was used, or `null` for none. A suggested command, in `next` or in `error.recovery`, already names the same one.

## Choose one for a project

When everything in a project is for one service, set its Profile once:

```sh
podyard self profile bind staging
```

Every command in that project then uses it, also from a subfolder. `podyard self profile unbind` removes it. The choice is stored on your machine and not in the project, so run `bind` again after the project has moved, and in each new git worktree.

Deleting a Profile does not change this choice, and `projectProfilesLeft` in the result of `delete` says how many projects still have it. Every command there fails with `NOT_FOUND`, even when only one other Profile is left. Run `bind` in the project with another Profile, or `unbind`.

## See where a value comes from

A variable such as `PODYARD_URL` wins over the value in the Profile. So when a command reaches the wrong service, look at each value and its `source`:

```sh
podyard self profile show --profile staging
```

It sends nothing. Without `--profile` it shows which Profile a command would use, and `chosenBy` says why.

## When it fails

- **`AMBIGUOUS`:** several Profiles exist and none was named. Repeat the command with `--profile`.
- **`NOT_FOUND`, with a message about a Profile:** no Profile has that name. The message says where the name came from, and which ones exist. Only `podyard self profile set` creates one. When the name is the one of the project, the Profile was deleted. If you are an agent, ask the user which one this project should use now.
- **`USER_ACTION_REQUIRED`:** an address or a time limit is missing or wrong, a variable [stands in the way of the sign-in](signing-in.md#when-it-fails), or the file of a Profile cannot be read. The message names the variable, the Profile or the file. Ask the user.

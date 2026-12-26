---
title: Sign in to a Podcast service
description: Store the account's token once with `podyard self auth login`, see whose account a command uses, sign out, and use a token for a single call.
---

# Sign in to a Podcast service

Every command except `podyard service status` acts for one account and needs its token. Store it once, with [the Profile](profiles.md) of the service:

```sh
podyard self profile set live --url https://podcasts.example.com
podyard self auth login --profile live --token-file token.txt
pass show podcasts/token | podyard self auth login --profile live --token-file -
```

The token comes from a file or a pipe, because whatever is typed into a command can be seen by other processes and stays in the shell's history. If you are an agent, do not write the token yourself, in a heredoc either: it would stay in your transcript. Ask the user for a file that holds it, or for the command that prints it.

The result names the account. When `account` is `null` and there is a warning, the token is stored but the service did not say whose it is, so check it with `podyard show list`.

With only one Profile, `--profile` can be left out. Without any, set `PODYARD_URL` for the `login`, which then creates the Profile `default` with that address.

## Change or remove it

- **Another token, or another account:** run `login` again. It replaces the earlier token.
- **Whose account a Profile uses:** `podyard self profile list` shows it. No command shows a token.
- **Sign out:** `podyard self auth logout --profile live --yes` removes the token and keeps the Profile. `podyard self profile delete live --yes` removes both.

## Use a token for one call

`PODYARD_TOKEN` signs in the one command it is set for, such as in CI. That command uses no Profile, so it needs `PODYARD_URL` too:

```sh
PODYARD_URL=https://podcasts.example.com PODYARD_TOKEN="$TOKEN" podyard show list
```

## When it fails

- **`AUTH_REQUIRED` with the outcome `not_started`:** nobody is signed in, or the Profile's address was changed after the sign-in. `error.recovery.command` is the `login` to run. It also needs `--token-file` with the file of the user.
- **`AUTH_REQUIRED` with another outcome:** the service does not accept the token. Ask the user for a new one and run `login` again. The old one stays until then.
- **`USER_ACTION_REQUIRED`:** the message names what is in the way.
  - `PODYARD_URL` names another service than the one the Profile is signed in to. The token is not sent there. Unset the variable, or make a Profile for that service.
  - `PODYARD_TOKEN` is set beside a Profile that was named, or during `login`. Use one of the two.
  - The address starts with `http:`. A token goes there only on the same machine.

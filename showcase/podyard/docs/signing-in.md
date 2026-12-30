---
title: Sign in to a Podcast service
description: Sign in through a link with `podyard self auth login` and `podyard self auth finish`, or store the account's token, see whose account a command uses, sign out, and use a token for a single call.
---

# Sign in to a Podcast service

Every command except `podyard service status` acts for one account. Sign in to it once, with [the Profile](profiles.md) of the service:

```sh
podyard self profile set live --url https://podcasts.example.com
podyard self auth login --profile live
```

The result holds a `link`. Open it in a browser on the machine that runs `podyard`, and approve. Run the command under `next` right after `login`, since it waits for the approval:

```sh
podyard self auth finish --profile live --timeout 90s
```

If the browser shows an error after the approval, such as "refused to connect", `finish` was not running yet. Reload that page while it runs. The approval is not lost. The same helps when the page says that your approval was not taken.

If you are an agent, show the user the `link` and the `instructions` before you run `finish`. The user sees nothing of what a command returns until you say it. When `finish` ends with `DEADLINE_EXCEEDED` or `UNAVAILABLE`, run the same command again: the link stays good until `expiresAt`. When it ends with `AUTH_REQUIRED`, the user denied it or the time is over, so ask before you start again with `login`.

### From another device

When `podyard` runs on a machine whose browser you cannot use, such as over SSH or in a container, sign in with a code instead:

```sh
podyard self auth login --profile live --method device
```

The result holds a `link` and a `code`. Open the link on any device, check that the page shows the same code, and approve. `finish` is the same. If you are an agent, show the user the code too.

### Whose account it is

`finish` names the account. When `account` is `null` and there is a warning, you are signed in but the service did not say to which account, so check it with `podyard show list`.

With only one Profile, `--profile` can be left out. Without any, set `PODYARD_URL` for the `login`, which then creates the Profile `default` with that address.

## Use a token you already have

A token takes one call and no link:

```sh
podyard self auth login --profile live --token-file token.txt
pass show podcasts/token | podyard self auth login --profile live --token-file -
```

The token comes from a file or a pipe, because whatever is typed into a command can be seen by other processes and stays in the shell's history. If you are an agent, do not write the token yourself, in a heredoc either: it would stay in your transcript. Ask the user for a file that holds it, or for the command that prints it.

## How long it lasts

`podyard` renews the sign-in by itself, also when the service refuses it before its time, and several commands at once share one renewal. A token that you gave it lasts as long as the service lets it.

A command that is stopped with `--timeout` or Ctrl+C can take up to 10 seconds to end after it has answered, because it stores the renewed sign-in first. Do not kill it in that time, or you may have to sign in again. Sign in on each machine on its own: a copy of the configuration folder stops working once one of the two has renewed.

## Change or remove it

- **Another account:** run `login` again, and `finish`. The new sign-in replaces the earlier one.
- **Whose account a Profile uses:** `podyard self profile list` shows it. No command shows a token.
- **Sign out:** `podyard self auth logout --profile live --yes` ends the sign-in at the service, removes it here and keeps the Profile. `podyard self profile delete live --yes` removes the Profile too. The warning `REVOKE_FAILED` says that the service did not confirm it.

## Use a token for one call

`PODYARD_TOKEN` signs in the one command it is set for, such as in CI. That command uses no Profile, so it needs `PODYARD_URL` too:

```sh
PODYARD_URL=https://podcasts.example.com PODYARD_TOKEN="$TOKEN" podyard show list
```

## When it fails

- **`AUTH_REQUIRED` with the outcome `not_started`:** nobody is signed in, the service has ended the sign-in, or the Profile's address was changed after it. `error.recovery.command` is the `login` to run. Without a command, `PODYARD_TOKEN` holds something that is no token, and the user has to correct it.
- **`UNAVAILABLE` whose message names the sign-in server:** the service could not renew the sign-in now. With the outcome `not_started` or `not_applied`, run the same command again.
- **`AUTH_REQUIRED` from `finish`:** the message says why this sign-in is over: denied, too late, another program took the port that the browser goes back to, or the answer came from another service. Run `login` again. If it is the last one twice, do not go on, and report it to whoever runs the service.
- **`AUTH_REQUIRED` with another outcome:** the service does not accept the token any more, and a renewal did not help. The old sign-in stays until the next `login`. What to do is in `error.recovery`:
  - `manual` with a `command`: run it. It is the `login` for the Profile.
  - `manual` without one: the token came from `PODYARD_TOKEN`, so the user has to set that variable to another one.
  - `reconcile`: something was changed before that, as when `episode publish` has created the Draft. First do what the end of the message says, which is to sign in or to have the variable replaced. Then do what the rest of it says, with the `command` when there is one.
- **`USER_ACTION_REQUIRED`:** the message names what is in the way.
  - A file of the sign-in cannot be written, so it cannot be renewed. Make the file that the message names writable. With the outcome `partial` something was changed before that, such as a Draft that `episode publish` has created: do what the message says about it, and do not repeat the command.
  - `PODYARD_URL` names another service than the Profile. No token is sent there, and `login` does not sign in to it. Unset the variable, or make a Profile for that service.
  - `PODYARD_TOKEN` is set beside a Profile that was named, or during `login` or `finish`. Use one of the two.
  - The address starts with `http:`. A token goes there only on the same machine.

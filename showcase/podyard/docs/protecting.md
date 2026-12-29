---
title: Protect a Show
description: Give a Show a listener password without typing it into a command, change it, and repeat a call that failed.
---

# Protect a Show

`podyard show protect` gives a Show a listener password, which a listener has to give from then on. It has at least 8 characters.

```sh
podyard show protect <show-id> --password-file password.txt --yes
pass show podcasts/tide-tables | podyard show protect <show-id> --password-file - --yes
```

`--yes` says that an earlier password may be replaced. Nobody can read that one back, and `podyard` cannot tell whether there is one. If you are an agent and do not know either, ask the user first.

The password comes from a file or a pipe, because whatever is typed into a command can be seen by other processes and stays in the shell's history. One line ending at the end is not part of it. If you are an agent, do not write the password yourself, in a heredoc either: it would stay in your transcript. Ask the user for a file that holds it, or for the command that prints it.

## Change it

Run the command again with another password, which replaces the earlier one. The result is the Show. No command returns the password or tells whether a Show has one.

## When it fails

The command may always be repeated with the same password, whatever `error.outcome` says, since that changes nothing more. `error.recovery` says whether that helps:

- **`INVALID_INPUT`:** the password is too short, or it was given in the command itself. The message names the flag to use and does not repeat the password. A password that was typed into a command is known to whoever reads that history, so ask the user for another one.
- **`NOT_FOUND`:** no Show has the ID. `podyard show get '<title>'` finds it.

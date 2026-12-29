---
name: podyard
description: Publish podcast Episodes and manage Shows with the `podyard` CLI. Use when a task names a podcast Show or Episode, such as a recording to publish, a publish that stopped halfway, an Episode to find, change, download or delete, a transcript to read, a Show to protect with a listener password, or an Announcement to a Show's followers.
---

# podyard

{{context}}

The folder in `data.docs` holds `publishing.md`, which explains how an Episode gets from a recording into a Show, `protecting.md`, which explains how a Show gets a listener password, `profiles.md`, which explains how to work with several Podcast services, and `signing-in.md`, which explains how to sign in to an account.

- **One recording:** `podyard episode publish` uploads it, sets its cover and adds it to a Show. While the audio is still processing, the result holds `next`, the command that tells you when it is ready.
- **Several recordings:** `podyard episode import` creates a Draft for each, an Episode that is in no Show yet. `podyard episode update` then adds each to its Show, which publishes it. With `--cover` it needs `--yes`, because an earlier cover is lost.
- **The transcript of an Episode:** `podyard episode transcript <episode-id> --wait --timeout 90s` waits until the audio is ready and returns the text. When the limit runs out first, run the same command again to go on waiting. It changes nothing.
- **A listener password for a Show:** `podyard show protect <show-id> --password-file <path> --yes` sets it from a file, and with `-` from a pipe. It replaces an earlier password for good, and no command tells whether there is one, so ask the user when you do not know. Never type the password into a command: let the user put it in a file, or pipe it from a secret manager. No command shows it again.
- **A failure with the code `AUTH_REQUIRED`:** nobody is signed in, or the service no longer accepts the sign-in. Go by `error.recovery`:
  - `manual` with a `command`: run it, and sign in as below.
  - `manual` without one: ask the user to put another token in `PODYARD_TOKEN`, since a sign-in does not change that variable.
  - `reconcile`: something was changed before the service refused the token. First do what the end of `error.message` says, which is to sign in or to ask for another token. Then go on as the rest of the message and the `command`, when there is one, say.
- **Signing in:** `podyard self auth login` returns at once with `data.link` and `data.instructions`. Show both to the user first and ask them to approve. Then run the command under `next` at once, with a `--timeout` such as `90s`, which waits for the approval. When it ends with `DEADLINE_EXCEEDED`, run it again: the link stays good, and a page that showed an error works after a reload. The link opens only on the machine that runs `podyard`. When the user is not at that machine, use `podyard self auth login --method device`: it returns `data.code` as well, which the user compares with the code on the page. When it ends with `AUTH_REQUIRED`, the user denied it or was too late, so ask before you start again. Never ask for a token itself. Later commands stay signed in.
- **More than one Podcast service:** each has a Profile, and `--profile <name>` on any command chooses it, such as `podyard show list --profile staging`. `podyard self profile list` shows the names. A command fails with `AMBIGUOUS` when it could mean several, so ask the user which one, and check `meta.profile` in the result. When it fails with `NOT_FOUND` because the Profile of the project was deleted, ask the user which one the project should use now, and do not choose another yourself.
- **A service that may be down:** `podyard service status` says whether the Podcast service answers. It needs no token.
- **A command that must answer in time:** give any command a limit, such as `podyard episode publish ferry.mp3 --title 'The last ferry' --description '' --show <show-id> --timeout 90s`. Choose one that ends before you stop waiting, because a command that is killed says nothing.
- **A failure with the code `DEADLINE_EXCEEDED`:** that limit ran out. Go by `error.recovery.strategy`:
  - `retry`: run the command again with a longer `--timeout`.
  - `retry_same_key`: the same, with the same `--idempotency-key`.
  - `reconcile`: something may have changed, so look before you repeat it. Run `error.recovery.command` when there is one, and go on as `error.message` says.
- **An `episode publish` or `episode import` that failed or was cut off:** read `publishing.md` before you run it again. It shows how to find what was created and finish it, and running it again without looking can create the same Episode twice.

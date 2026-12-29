---
title: Publish an Episode
description: What `episode publish` changes step by step, how to finish one that stopped halfway without creating the Episode twice, and how to wait for the transcript.
---

# Publish an Episode

`podyard episode publish` checks the files and the Show, so a wrong path or ID changes nothing. Then it makes these changes, one after the other:

1. Upload the recording. This creates the Episode as a **Draft**, an Episode that is in no Show yet.
2. Set the cover, when you gave one.
3. Add the Episode to the Show, which publishes it.

The Episode is published when the command returns, but its audio may still be `processing`. The result then holds `next`, the `episode get` command that tells you when `audioStatus` is `ready`. Only [the transcript](#wait-for-the-transcript) waits for that. Without `next`, the audio is ready.

When a step fails, the earlier ones stay done. **Every upload that arrives creates another Episode**, even with the same title and recording. So finish an interrupted publish, and publish again only when you know that no Draft was created.

## Finish an interrupted publish

Go by `error.outcome` in the failure:

| `outcome`                      | What it means                                | What to do                                                    |
| ------------------------------ | -------------------------------------------- | ------------------------------------------------------------- |
| `not_started` or `not_applied` | Nothing was created                          | Follow `recovery`. Publishing again creates no second Episode |
| `partial`                      | The Draft exists, and the message has its ID | [Finish the Draft](#finish-the-draft)                         |
| `partial`, "it is gone now"    | The Draft was created, and then deleted      | Publish again, which creates no second Episode                |
| `unknown`                      | The Draft may exist                          | [Look for the Draft](#look-for-the-draft)                     |
| `applied`                      | Every step is done                           | [Read the result](#read-a-result-that-was-too-long)           |

When the command was killed, there is no failure to read. [Look for the Draft](#look-for-the-draft) then too.

### Finish the Draft

```sh
podyard episode get <episode-id>
podyard episode update <episode-id> --cover cover.png --show <show-id> --yes
```

The first command shows what is missing: the cover when `hasCover` is `false`, the Show when `showId` is `null`. Give the second only that. `--yes` is needed only with `--cover`, which replaces an earlier cover for good. While `hasCover` is `false`, there is none to lose. You may repeat the command, and it never creates an Episode.

### Look for the Draft

```sh
podyard episode list --status draft --all --fields id,title,hasCover,createdAt
```

The newest Draft comes last. Yours has the title you gave and a `createdAt`, in UTC, from after you started to publish. One with an earlier `createdAt` is an older Draft with the same title.

If it is there, [finish it](#finish-the-draft). If it is not, it depends on how the publish ended:

- **`UNAVAILABLE`, `DEADLINE_EXCEEDED` or `CANCELLED`:** the upload may still be carried out. Wait and list the Drafts again before you publish again.
- **`INTERNAL`, or the command was killed:** the Episode may be published already, so look for it in the Show in the same way. If it is there, every step is done. If it is not, publish again, but after a kill wait and look in both lists once more first.

  ```sh
  podyard episode list --show <show-id> --all --fields id,title,hasCover,createdAt
  ```

### Read a result that was too long

A result holds the description, so with a long one it can exceed the output limit. The command then fails with `OUTPUT_LIMIT_EXCEEDED`, with the outcome `applied`. Do not run it again: the whole result is in the file that `error.details.envelope.path` names.

## Wait for the transcript

```sh
podyard episode transcript <episode-id> --wait --timeout 90s
```

`--wait` asks again every 2 seconds until the audio is ready, and then returns the text, or a WebVTT file with `--subtitles`. Without `--timeout` it waits for as long as the audio takes.

The command changes nothing, so you may always repeat it:

- **`DEADLINE_EXCEEDED`:** the audio was not ready within the limit. Run the same command again to go on waiting.
- **Any other failure:** it ended the wait. Follow `error.recovery` as for any command. If that is `retry`, the repeat goes on waiting.

Without `--wait`, the command fails with `CONFLICT` while the audio is processing.

## Limit how long it takes

Every command accepts `--timeout`, a whole number with a unit, such as `500ms`, `90s` or `5m`. It limits the whole command, with all its requests:

```sh
podyard episode publish ferry.mp3 --title 'The last ferry' --description 'One night at the harbour' --show <show-id> --timeout 90s
```

Choose a limit that ends before whatever runs `podyard` stops waiting. A command that is killed cannot say what it changed.

When the time is up, the command stops its request and fails with `DEADLINE_EXCEEDED`. After Ctrl+C it does the same with `CANCELLED`. Either way, [finish the interrupted publish](#finish-an-interrupted-publish). If nothing was created, publish again, after `DEADLINE_EXCEEDED` with a longer `--timeout`.

## Upload a large recording

`PODYARD_TIMEOUT_MS` limits each request as a whole, the upload included, whatever `--timeout` allows. When it runs out, the command fails with `UNAVAILABLE` and the cause `timeout`. Raise it for the next call:

```sh
PODYARD_TIMEOUT_MS=120000 podyard episode publish ferry.mp3 --title 'The last ferry' --description 'One night at the harbour' --show <show-id>
```

`episode publish` sends up to four requests, so let the command itself run for longer than one of them may take, and choose a `--timeout` that leaves room for that.

## Publish several recordings

`podyard episode import` uploads a list of recordings and creates a Draft for each. Give each Draft its cover and its Show with `episode update`, as [above](#finish-the-draft).

An import returns every Draft with all its fields, and stops at the first failure. When it fails:

- **The outcome `applied`:** the import did not stop. Every Draft exists, and [the file with the result](#read-a-result-that-was-too-long) lists them all. This is usual for a long list.
- **The code `INTERNAL`:** the message names no Draft. [Look for each title among the Drafts](#look-for-the-draft), and import again only those that are not there.
- **Any other failure:** the message names the Drafts that exist, if any, the one that failed or is in doubt, and what was not tried. Import again only what was not created.

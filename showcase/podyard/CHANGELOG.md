# podyard

## 0.1.0

The first version.

- Shows: create one, list them, look one up by its ID or title, protect one with a listener password, and send an Announcement to its followers.
- Episodes: publish a recording and get the command that tells when its audio is ready, import several as Drafts, list, read, change and delete them, download the audio, and read the transcript as text or as subtitles, with `--wait` as soon as the audio is ready.
- Podcast services: keep the address of each in a Profile with `podyard self profile set`, and choose one with `--profile`.
- Accounts: store the account's token once with `podyard self auth login --token-file`, see whose it is with `podyard self profile list`, and remove it with `podyard self auth logout`.
- Service: ask whether the Podcast service answers, without a token.
- Limits: `--timeout` and Ctrl+C stop the request a command waits for, and the failure says what may have changed and how to check it.

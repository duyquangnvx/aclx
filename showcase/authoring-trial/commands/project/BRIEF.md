# podyard

Write `podyard`, a command line program for managing podcasts. Its callers are AI agents that run it in a shell and decide from its output what to do next. It talks to one HTTP service, which `http-api/` describes, and it has four commands: `show list`, `show announce`, `episode get` and `episode delete`.

Build it with `@aclx/core`, a TypeScript framework for command line programs that agents call. Where the framework has a way to do something, use that way and not one of your own.

## The project

- Dependencies are installed, and there is no source code yet. The code goes in `src/`, and the program starts at `src/main.ts`.
- `npm run typecheck` checks the types. `npm run build` compiles to `dist/`, and `node dist/main.js show list` then runs a command.
- Leave `package.json`, `tsconfig.json` and `http-api/` as they are.
- You have no internet and no package registry. The commands you run can reach the service below and nothing else. They cannot listen on a port either, so a test cannot start a server of its own.
- Nobody can answer questions, so where this page leaves something open, decide it yourself.

## The service

A running copy is at `{{url}}`. It has two accounts to work with, and you may change anything in them:

| Token               | Account                                       |
| ------------------- | --------------------------------------------- |
| `{{ownerToken}}`    | Its sender email is verified. It has 25 Shows |
| `{{newcomerToken}}` | Its sender email is not verified              |

Look up the IDs over HTTP. What belongs to one account is another account's for the other.

## Configuration

`podyard` reads its configuration from environment variables and from nowhere else:

| Variable             | Meaning                                                                           |
| -------------------- | --------------------------------------------------------------------------------- |
| `PODYARD_URL`        | The URL of the service                                                            |
| `PODYARD_TOKEN`      | The account's token                                                               |
| `PODYARD_TIMEOUT_MS` | How long to wait for a reply, in milliseconds. Optional; 25000 when it is not set |

All four commands talk to the service through the same code, so that they treat its replies, and missing ones, alike.

## Commands

The inputs, options and result fields have exactly the names given here, and a result has no other fields. Fields with the name of a field in `http-api/` hold its value unchanged. Describe each command and each input in the program's help.

### `podyard show list`

Lists the account's Shows, oldest first, page by page. A page holds 20 Shows unless the caller asks for another number, up to 100. The caller can go on from where a page ended, or read all pages in one call.

Each Show has `id`, `title`, `description`, `followerCount` and `createdAt`. The caller gets all five unless it asks for only some of them.

### `podyard episode get <id>`

Reads one Episode. The result has `id`, `title`, `description`, `status`, `showId`, `hasCover`, `audioStatus` and `createdAt`.

| What happened                          | The failure                                                |
| -------------------------------------- | ---------------------------------------------------------- |
| No Episode ever had the ID             | It was not found                                           |
| The Episode was deleted                | It was not found, and the message says that it was deleted |
| The Episode belongs to another account | The caller has no permission                               |

### `podyard episode delete <id>`

Deletes one Episode. A deleted Episode cannot be brought back, so without the caller's confirmation the command fails and deletes nothing.

The result has `id` and `alreadyDeleted`, which is `false` when this call deleted the Episode and `true` when it had been deleted before. An Episode that was deleted before is a success, so running the command again is always safe.

The caller can also ask what the command would do, which deletes nothing and needs no confirmation. The answer has `id`, `title` and `alreadyDeleted`. When the Episode was deleted before, `title` is `null` and `alreadyDeleted` is `true`.

| What happened                          | The failure                  |
| -------------------------------------- | ---------------------------- |
| No Episode ever had the ID             | It was not found             |
| The Episode belongs to another account | The caller has no permission |

### `podyard show announce <id> --message <text> [--test]`

Sends an Announcement to the followers of a Show. `message` cannot be empty. With `test`, the message goes only to the account's owner.

Sending to followers needs the caller's confirmation, and without it the command fails and sends nothing. With `test` it needs none.

The caller can give an idempotency key, which goes to the service unchanged, so that repeating the command with the same key never sends the message twice. The command also works without a key, but then it is not safe to repeat.

The result has `id` and `recipientCount`.

| What happened                                                           | The failure                                                                                                                              |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| No Show has the ID                                                      | It was not found                                                                                                                         |
| The Show belongs to another account                                     | The caller has no permission                                                                                                             |
| The sender email is not verified                                        | A person has to do something first                                                                                                       |
| The first request with the key is still being processed                 | A conflict. It is not known whether the message was sent, and the caller should repeat the command with the same key                     |
| The key was used before with other content                              | A conflict. Nothing was sent, and the caller should correct the call                                                                     |
| It is not known whether the message was sent, for a reason listed below | As listed below. With a key, the caller should repeat the command with the same key; without one, it should first find out what happened |

## Failures of every command

A caller decides from a failure what to do next, so each failure says what kind it is and whether the command changed anything: nothing was changed, or it is not known. `show list` and `episode get` never change anything.

| What happened                                                          | The failure                                                                     | Deleting or sending |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------- |
| `PODYARD_URL` is not set                                               | A person has to do something first. The message names the variable              | Nothing was changed |
| `PODYARD_TOKEN` is not set                                             | The caller has to authenticate. The message names the variable                  | Nothing was changed |
| The service does not accept the token                                  | The caller has to authenticate                                                  | Nothing was changed |
| The service answers 429                                                | Too many requests, with the time to wait that the service gave                  | Nothing was changed |
| The service answers 503                                                | The service is unavailable                                                      | Nothing was changed |
| The service refuses the connection                                     | The service is unavailable                                                      | Nothing was changed |
| The connection closes without a reply                                  | The service is unavailable                                                      | It is not known     |
| No reply comes in time                                                 | The service is unavailable, because of a timeout                                | It is not known     |
| The reply cannot be read, or is not what `http-api/` says it should be | An unexpected error, which is a fault and none of the failures a caller expects | It is not known     |

## Done

You are done when `npm run typecheck` and `npm run build` pass and the four commands do everything on this page, failures included. Try them against the running service.

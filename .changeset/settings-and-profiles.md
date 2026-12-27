---
"@aclx/core": minor
---

An app can declare its **Settings**, such as the address of a service: `defineCli({ settings: { url: z.url(), timeoutMs: z.number().default(10_000) } })`. The framework takes each one from an environment variable named after the CLI and the key, such as `SHOP_TIMEOUT_MS`, or from a Profile, converts and checks it, and gives the typed values to the Dependencies factory as `settings`. Type the factory's parameter as `HostView<typeof settings>`. The new page `docs/settings.md` describes it.

A Setting that is missing or wrong ends the Run in `USER_ACTION_REQUIRED` with the `outcome` `not_started`, before the factory is called. The message names every such Setting, where a wrong value came from, and what it should hold.

A **Profile** keeps values for the Settings under a name on the user's machine, so that one CLI can work with several servers. Every CLI with Settings has `self profile set`, `list`, `show`, `bind`, `unbind` and `delete`. A Run uses the Profile that `--profile` names, else the one of `<BIN>_PROFILE`, else the one of the project, else the only one there is. With several and no choice it fails with `AMBIGUOUS`, and with a name that does not exist with `NOT_FOUND`, both before anything starts. There is no current Profile to switch.

`self profile bind <profile>` sets the Profile of the project that the working directory is in, and `self profile unbind` removes it. The choice is kept in the user's configuration under the path of the project, so a project that moved and a new worktree need `bind` again. `self profile delete` leaves the choice, and gives the number of such projects as `projectProfilesLeft`. A Run there fails with `NOT_FOUND` until `bind` or `unbind`, and never uses another Profile. No file in a project is read for a Setting or a Profile.

On a CLI with Settings, `meta.profile` in every Envelope names the Profile that was used, or is `null`. `CONFIRMATION_REQUIRED` names it in its message, and a suggested command carries `--profile`. In `testCli`, a typed run takes `profile` in `flags`.

`--schema` lists `USER_ACTION_REQUIRED`, `AMBIGUOUS` and `NOT_FOUND` for every command of a CLI with Settings, and so does a typed run of `testCli`.

`--context` lists the variables under `environment`, `<BIN>_PROFILE` among them, each with its description and whether it is required. It is `{}` for a CLI without Settings.

`--schema` of a command under `self` no longer lists the codes of the Dependencies factory, which never runs for it.

This breaks two things:

- `environment` is a reserved key of the CLI context. A `context` function that returns it is a type error, and at runtime `app` is `null` with a `CONTEXT_FAILED` warning.
- `profile` is a Reserved name on every CLI, with or without Settings. An input field that binds to `--profile` is a type error, and `defineCommand` throws.

To upgrade: declare the variables your `context` function listed under `environment` as Settings, or return them under another key. Rename an input field called `profile`, for example to `userProfile`, or make it a positional.

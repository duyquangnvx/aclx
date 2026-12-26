---
"@aclx/core": minor
---

An app can declare its **Settings**, such as the address of a service: `defineCli({ settings: { url: z.url(), timeoutMs: z.number().default(10_000) } })`. The framework reads each one from an environment variable named after the CLI and the key, such as `SHOP_TIMEOUT_MS`, converts and checks it, and gives the typed values to the Dependencies factory as `settings`. Type the factory's parameter as `HostView<typeof settings>`. The new page `docs/settings.md` describes it.

A Setting that is missing or wrong ends the Run in `USER_ACTION_REQUIRED` with the `outcome` `not_started`, before the factory is called. The message names every such variable and what it should hold. `--schema` lists the code for every command of a CLI with Settings, and so does a typed run of `testCli`.

`--context` lists the variables under `environment`, each with its description and whether it is required. It is `{}` for a CLI without Settings.

`--schema` of a command under `self` no longer lists the codes of the Dependencies factory, which never runs for it.

This breaks one thing: `environment` is a reserved key of the CLI context. A `context` function that returns it is a type error, and at runtime `app` is `null` with a `CONTEXT_FAILED` warning.

To upgrade: declare the variables your `context` function listed under `environment` as Settings, or return them under another key.

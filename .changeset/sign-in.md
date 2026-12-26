---
"@aclx/core": minor
---

An app can require a sign-in: `defineCli({ settings, auth: { server: "url", methods: ["token"], load: () => import("./auth.js") } })`. Every command then needs an access token, and the framework gives the Dependencies factory `token()`, which returns it. Type the factory's parameter as `SignedInView<typeof settings>`. `server` is the key of the Setting with the address of the service, and the module of `load` default-exports a function from the Settings (`SettingsOf<typeof settings>`) to `AuthOptions`: an optional `identify` that asks the service whose token it is. The new page `docs/signing-in.md` describes all of it.

A person stores a token with a Profile through `self auth login --token-file <path|->`, and `self auth logout` removes it. The token is kept in a file that only the user can read. `self profile list` and `show` say which account each Profile is signed in to, and no command prints a token. Without any Profile, `login` creates `default`.

A stored token goes only to the server it was stored for. When a variable names another server the Run ends in `USER_ACTION_REQUIRED`, and when the Profile's value was changed in `AUTH_REQUIRED`, both before the factory is called. No token goes to an `http:` address, except on the same machine.

The environment variable `<NAME>_TOKEN`, such as `SHOP_TOKEN`, signs in one Run. That Run uses no Profile, and fails with `USER_ACTION_REQUIRED` when `--profile` or `<NAME>_PROFILE` names one as well. `--context` lists the variable under `environment`.

Without a sign-in a command ends in `AUTH_REQUIRED` with the `outcome` `not_started`, before the factory is called, and suggests `self auth login`. `--schema` lists the code for every command of such a CLI, and a typed run of `testCli` has it too.

A command that needs no account declares `auth: false`. It runs without a sign-in and gets the token when there is one. When it calls `token()` without a sign-in and lets the error through, the Run ends in `AUTH_REQUIRED` and not in `INTERNAL`, also when a client wrapped the error and kept it as the `cause`.

What `--debug` prints of an error has `***` in place of the token.

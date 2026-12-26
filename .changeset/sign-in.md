---
"@aclx/core": minor
---

An app can require a sign-in: `defineCli({ settings, auth: {} })`. Every command then needs an access token, which the framework reads from the environment variable `<NAME>_TOKEN`, such as `SHOP_TOKEN`. It gives the factory `token()`, which returns the token. Type the factory's parameter as `SignedInView<typeof settings>`. `auth` needs `settings`. The new page `docs/signing-in.md` describes it.

Without a token a command ends in `AUTH_REQUIRED` with the `outcome` `not_started`, before the factory is called, and the message names the variable. `--schema` lists the code for every command of such a CLI, a typed run of `testCli` has it too, and `--context` lists the variable under `environment`.

A command that needs no account declares `auth: false`. It runs without a sign-in and gets the token when there is one. When it calls `token()` without a sign-in and lets the error through, the Run ends in `AUTH_REQUIRED` and not in `INTERNAL`, also when a client wrapped the error and kept it as the `cause`.

What `--debug` prints of an error has `***` in place of the token.

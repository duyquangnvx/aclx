---
"@aclx/core": minor
---

A CLI now uses the proxy that its environment names. `run(cli)` applies `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`, and their lower-case forms, to the whole process. That covers the sign-in, `fetch`, and what an app sends with Node's `http` and `https`. A request to `localhost`, a name under it, `127.0.0.1` or `[::1]` does not go through the proxy, also when `NODE_USE_ENV_PROXY=1` is set. `docs/runs.md` describes it.

An address that cannot be used, such as one without `http://`, ends the Run with `USER_ACTION_REQUIRED` and the `outcome` `not_started`, before anything of the app is called. The message names the variable and not its value. `--debug` prints `***` in place of the password of a proxy. `--schema` now lists `USER_ACTION_REQUIRED` for every command of an app.

`--help` and the other Discovery flags do not read the variables, and `testCli` applies no proxy.

To upgrade: add a host to `NO_PROXY` when the environment names a proxy that the CLI should not use for it. An app that sets a global agent of `http` or `https`, or a global dispatcher of `fetch`, before `run(cli)` now sets it in the module of its Dependencies, since a proxy replaces an earlier one.

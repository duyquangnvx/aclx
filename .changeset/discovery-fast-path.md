---
"@aclx/core": minor
---

Add the `--version` and `--context` Discovery flags, answered on a fast path that loads no command and validates no other argument, wherever the flag stands before `--`. `--version` prints the `version` from the package's `package.json`. `--context` always exits 0 with an empty stderr and returns `{ name, version, docs, changelog, app }`: absolute paths to `docs/` and `CHANGELOG.md` by convention, or to the `./…` paths declared as `docs` and `changelog` on `defineCli` (`false` turns one off), resolved against the nearest `package.json` above the entry file's real path. A missing declared resource is `null` plus a warning. `defineCli` takes a synchronous `context: () => Json` extension, reported under `app` (`null` plus a warning if it throws). `testCli(cli, { packageRoot })` sets where these resolve; a result's `envelope` is now `null` when stdout carries text. Discovery Envelopes carry no `meta.runId`.

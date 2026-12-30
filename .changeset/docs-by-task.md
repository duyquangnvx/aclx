---
"@aclx/core": patch
---

The docs in the package are divided by what a change needs. `commands.md`, `http.md` and `failures.md` hold what every command needs. `connect.md` holds the Settings, the HTTP client and the Dependencies factory, and replaces `settings.md` and `dependencies.md`. `accounts.md` holds Profiles and the sign-in, and replaces `signing-in.md`. `long-work.md` holds `pending`, waiting and what stops a Run, and `own-client.md` the use of an SDK or a database. What was left of `runs.md` is in `failures.md`. The pages now show how to handle several refusals of one request, how to download a file with the HTTP client, how to share one client between the commands and the sign-in, and how to test against a server.

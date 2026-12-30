---
"@aclx/core": patch
---

A command whose Profile has no sign-in for its server names the `login` to run only when `login` would take that server. When a variable names another server than the Profile, the address is not `https`, or nothing names a server, the command is `USER_ACTION_REQUIRED` with the reason that `login` gives, and `self profile show` says the same. It was `AUTH_REQUIRED`, and the user got a token before `login` refused it. The message about a variable now names the server that the Profile is for, and not the one it was signed in to.

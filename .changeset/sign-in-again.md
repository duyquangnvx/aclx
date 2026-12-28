---
"@aclx/core": minor
---

An `AUTH_REQUIRED` that your app returns, such as after a 401 from the service, now tells the caller how to sign in again. When `fail("AUTH_REQUIRED")` names no `command` and its strategy is `manual`, the framework adds `self auth login` with the Profile of the Run, for a handler, a `plan` and the Dependencies factory. When the token came from `<BIN>_TOKEN`, it adds no command, and the message says that the user has to replace the variable. A failure with another strategy or a `command` of its own keeps both, and its message says how to sign in, such as after a `partial` change. A CLI without `auth` is left as it is.

To upgrade: remove "sign in again with …" from the messages of your own `AUTH_REQUIRED` failures, and change the tests that compare such a failure as a whole.

---
"@aclx/core": patch
---

A failure says once how to sign in. An `AUTH_REQUIRED` said it twice when the app returned it with the message of the error that `token()` rejects with, and so did `self auth finish`. That error now says only what is wrong, and the framework adds the rest when the Run ends. The message no longer repeats the `login` that `error.recovery.command` holds.

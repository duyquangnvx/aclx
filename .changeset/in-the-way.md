---
"@aclx/core": minor
---

When a proxy refuses the way to the sign-in server, or its certificate is not trusted, `self auth login`, `self auth finish` and the renewal of a token still end in `UNAVAILABLE`, but with the strategy `manual` and no longer `retry`, since a repeat fails in the same way. The message says what is in the way, with the status of the proxy or the reason of the certificate, and what to ask the user to check. A server that does not answer with HTTP is `USER_ACTION_REQUIRED`. Every other failure to reach it keeps `retry`, and its message now says whether there was no connection, no reply in time or a lost one.

The warning `REVOKE_FAILED` of `self auth logout` says why the server did not confirm the end.

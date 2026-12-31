---
"@aclx/core": patch
---

`self auth logout` and `self profile delete` remove the sign-in on this machine before they end it at the server. When its file cannot be removed, nothing has changed and the server is not asked. Before, the server had already ended it, and the failure said `not_applied`. A file that cannot be removed after that, of a sign-in that waited for the user or of the Profile, makes the failure `partial`. It says that the Profile is signed out, and keeps the warning `REVOKE_FAILED`. A delete that had removed only a sign-in that waited is `partial` too. Of two calls that delete one Profile at once, the second is now `NOT_FOUND`, as a later repeat is.

A command that is stopped before it could read the sign-in no longer says that another call changes it. A stopped `self auth finish` says that the sign-in still waits.

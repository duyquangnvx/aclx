---
"@aclx/core": patch
---

`self auth logout` and `self profile delete` remove the sign-in on this machine before they end it at the server. When its file cannot be removed, nothing has changed and the server is not asked. Before, the server had already ended it, and the failure said `not_applied`. Of two calls that delete one Profile at once, the second is now `NOT_FOUND`, as a later repeat is.

---
"@aclx/core": minor
---

A handler's `fail()` may return the Dependencies factory's codes as well as the command's own: at runtime any code in `defineCli`'s `deps.errors` passes the misuse check, and in the type a handler accepts the codes the registered factory (`Register['deps']`) returns.

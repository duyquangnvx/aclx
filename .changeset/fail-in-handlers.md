---
"@aclx/core": patch
---

A handler that reads its arguments can now return `fail()` directly on a `write` or `destructive` command whose Idempotency is `keyed` or `none`. It used to be a type error unless the failure was stored in a constant first.

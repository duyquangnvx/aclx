---
"@aclx/core": patch
---

A `.refine()` or `.transform()` that throws in `output`, `planOutput` or the item schema of a Collection is `INTERNAL` with exit code 5 and an `outcome`. The CLI ended with a stack trace and exit code 1, and its caller did not learn that the change was made.

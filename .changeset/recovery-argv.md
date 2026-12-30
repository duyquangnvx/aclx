---
"@aclx/core": patch
---

`error.recovery` has a type for `argv` and `stdin` beside `command`, so a test can read them without narrowing first.

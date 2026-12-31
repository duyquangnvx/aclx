---
"@aclx/core": patch
---

A `t.file()` or `t.image()` in an output union is written also when the same option has a `.transform()` on another field. Its bytes went into `data`. A `.refine()` or `.transform()` in such a union now runs once per Run instead of three times.

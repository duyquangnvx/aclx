---
"@aclx/core": patch
---

A handler and a `plan` may now return `readonly` arrays and tuples at any depth, in the items of a Collection too, so a value declared `readonly string[]` or `as const` no longer has to be copied. It used to be a type error unless the output held a Resource type.

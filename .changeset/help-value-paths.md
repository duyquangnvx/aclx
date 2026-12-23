---
"@aclx/core": patch
---

A command's `--help` still lists every field it returns, and now marks the ones `--value` refuses with `not for --value`: arrays, records, fields of undeclared type, a field that may be a scalar or an object or an array, and `data` that is itself a scalar. `--value` on a field that may be a scalar or an array now says so and to read it from `data` instead; it used to say only that the field is or goes through an array.

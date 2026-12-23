---
"@aclx/core": patch
---

`--value` on a field that may be a scalar or an object, such as a union of text and `t.file()`, now says that it cannot print the field and to read it from `data` instead. It used to say that the field is an object and to name one of its fields.

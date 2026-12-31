---
"@aclx/core": minor
---

`defineCommand` refuses a `.refine()` or `.check()` on an object, list or union that holds a `t.file()` or `t.image()`. The check ran before the file was opened or written, so in an input it saw an internal value and in an output it did not see the type it was given. `.min()`, `.max()`, `.length()` and `.nonempty()` on a list of files still work.

To upgrade, move the check to a part without the file: `z.object({ order: orderSchema, pdf: t.file() })` instead of `orderSchema.extend({ pdf: t.file() })`. A check that needs the file goes in the handler, in `plan` when there is one, which returns `fail("INVALID_INPUT", { issues })`.

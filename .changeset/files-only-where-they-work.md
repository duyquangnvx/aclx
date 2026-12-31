---
"@aclx/core": minor
---

`defineCommand` refuses a `.refine()` or `.check()` on an object, list or union that holds a `t.file()` or `t.image()`. The check ran before the file was opened or written, so in an input it saw an internal value and in an output it did not see the type it was given. `.min()`, `.max()`, `.length()` and `.nonempty()` on a list of files still work.

An `.extend()` keeps the checks of its schema, so `orderSchema.extend({ pdf: t.file() })` is refused when `orderSchema` has one. To upgrade without a change for callers, declare `z.object({ ...orderSchema.shape, pdf: t.file() })` and do the check in the handler, with `orderSchema.safeParse()` for example. In a new command, put the check on a part of its own: `z.object({ order: orderSchema, pdf: t.file() })`. A check on an input goes in the handler, in `plan` when there is one, which returns `fail("INVALID_INPUT", { issues })`. A check on what `run` returns goes in `run`.

`defineCommand` also refuses a file in the `.catchall()` of a `z.object`. An input that declared one refused every file, and an output put the bytes into `data`. Give each file a field of its own.

A file in the items of a `collection()` or in `planOutput` is now a type error, and `defineCommand` refuses it. The handler could not return what it had declared: the type asked for a string where the schema asked for the contents. Return one file from a command of its own, or return the list with its files in a `z.object` output instead of a `collection()`. In a plan, describe the file, such as by its name.

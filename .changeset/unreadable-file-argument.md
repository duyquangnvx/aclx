---
"@aclx/core": patch
---

A `t.file()` or `t.image()` argument, or one of a type from `t.defineType`, that names a file the process may not read is now `INVALID_INPUT` with an `unresolvable` issue on the argument, such as `--doc: Expected a readable file at /tmp/locked.pdf (EACCES)`, before the Dependencies and the handler run. It used to be `INTERNAL`, in some cases after the handler had started.

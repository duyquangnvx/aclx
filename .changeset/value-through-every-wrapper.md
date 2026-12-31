---
"@aclx/core": patch
---

`--value` prints a field that is declared with `.pipe()`, `z.preprocess()`, `.prefault()`, `.catch()`, `z.nonoptional()`, `z.exactOptional()`, `z.stringbool()`, `z.templateLiteral()` or `z.intersection()`, and a field of an object that one of these holds. It refused them, and `--help` called them `not for --value`. `--help` now names the type that is printed, such as `string`, and no longer the wrapper, such as `pipe`. It also works for an output with a `z.lazy()` that builds its schema in place, such as `z.lazy(() => z.object({ ... }))`, and that leads back to itself; it exited 5.

---
"@aclx/core": minor
---

Three kinds of output no longer make a correct handler a type error:

- A handler, a `plan` and `page()` may write a literal or a tuple in place: `run: () => ({ state: "open" })` fits `z.object({ state: z.enum(["open", "closed"]) })` without `as const`. Only an `async` handler whose whole output is a literal still needs it.
- `z.any()` in an output takes any value, as `z.unknown()` does.
- A schema that refers to itself, and `z.json()`, work in `input` and `output`. Before, a schema that refers to itself also overflowed the stack in `defineCommand`. One that holds a Resource type is rejected with a message.

`--help` now names the kinds of value a `z.lazy()` or `z.json()` field takes, and `--value` reaches fields inside a `z.lazy()`.

To upgrade: `page()` now keeps literal types, so `page([1])` is a `Page<1>` and no longer a `Page<number>`. Write `page<number>([1])` where the wider type is needed. The types now look for a Resource type at most 8 levels deep: move a `t.file()` or `t.image()` that sits deeper in an output further up.

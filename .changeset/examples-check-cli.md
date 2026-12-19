---
"@aclx/core": minor
---

Add Examples and `checkCli`. `defineCommand` takes `examples: [{ description, input }]`, with `input` typed like `next()`'s (the input as an agent passes it); a leaf's `--help` shows each as `# <description>` and its Bash command line, after Execution, falling back to `--input -` with a quoted heredoc when a value has no argv form, and its `--schema` carries them as `examples`. `defineCommand` does nothing with them. `checkCli(cli, { packageRoot? })` from `@aclx/core/testing` loads every command, checks that each module's `input` export is the object it passes to `defineCommand` (and, by type, that their types match), generates every `--help` and `--schema`, runs `--context` and reports its warnings, checks that every declared Shipped resource (docs, changelog, skills) exists, and parses each Example with the input schema, without resolving Resource types, then renders it, binds it back and compares. It never builds the Dependencies and runs no handler. It returns `CliProblem[]`, each `{ path, example?, message, thrown? }`, with `path` `""` for the CLI itself; an empty list means the CLI passed.

To upgrade: a leaf's `--schema` data has a new `examples` key, `[]` for a command without Examples.

---
"@aclx/core": minor
---

Add `input` and `cli` to `defineCommand`: the input shape binds to argv by fixed rules, each key to one kebab flag (`dueDate` → `--due-date`), with `cli.positional` and one-letter `cli.alias`. Argv strings are converted to each field's wire type before the Zod parse; booleans take `--x`, `--no-x` or `--x=true|false`, arrays repeat their flag, and other non-scalar fields take JSON text. The handler receives the parsed input as `run({ input })`. Every binding or parse problem is one `INVALID_INPUT` issue with a field path and a `kind` (exit 2), and binding mistakes in a definition are type errors and throws at `defineCommand`.

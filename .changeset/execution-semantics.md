---
"@aclx/core": minor
---

Add Execution semantics. `execution` on a `write` or `destructive` command takes `confirm`, a boolean or a function of the parsed input, defaulting to `true` for `destructive` and `false` for `write`; where it applies, a Run without `--yes` fails after input validation as `CONFIRMATION_REQUIRED` (exit 2, `correct_input`), pointing to `--dry-run` when the command has a plan. `defineCommand` takes an optional `plan` on `write`/`destructive` commands, which adds `--dry-run`: it needs no `--yes` and returns `{ ok: true, plan, meta }` (the new `DryRun` Envelope type) without calling `run`; a real Run calls `plan`, then `run` with `{ plan }`. A `keyed` command takes `--idempotency-key <key>` (1 to 255 visible ASCII characters), handed to `plan` and `run` as the branded `IdempotencyKey` `idempotencyKey`, and a failure that may have changed state then advises `retry_same_key`. `--idempotency-key` on a command that is not keyed fails as `not_applicable`.

To upgrade: a `destructive` command now needs `--yes` unless it sets `confirm: false` or a `confirm` function; the type `Command` takes the plan's type as a fifth type argument.

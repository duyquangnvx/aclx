---
"@aclx/core": minor
---

Declare a plan's schema, pass Framework flags in typed test runs, and keep a dry run under the Output budget. `plan` now requires `planOutput`, a Zod schema, and `planOutput` requires `plan` (a type error, and `defineCommand` throws otherwise). `plan` returns `planOutput`'s input type; the framework parses every plan with it, so the dry-run Envelope and `run`'s `plan` carry the parsed value, and a plan it rejects fails as `INTERNAL` with outcome `not_applied` before `run`. A typed `testCli` run takes `flags` in its options, `run(path, input, { flags })`, holding the Framework flags the command offers: `yes`, `dryRun` only with a plan, `idempotencyKey` only on a `keyed` command, and `output` only when the output is one Resource type (`RunFlags<P>` types them); they render before the input's argv, and `dryRun: true` types the result's Envelope as `DryRun<Plan>`. The `--dry-run` Envelope now falls under the Output budget: over it, the Run fails `OUTPUT_LIMIT_EXCEEDED` with outcome `not_applied` and recovery `correct_input`.

To upgrade: add `planOutput` beside every `plan`, for example `planOutput: z.object({ remove: z.array(z.string()) })`; the type `Command`'s fifth type argument is now the plan's schema instead of its value type, and `CommandResult`'s second type argument is whether the run passed `dryRun`.

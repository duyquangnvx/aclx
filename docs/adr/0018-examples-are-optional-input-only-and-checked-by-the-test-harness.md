# Examples are optional, carry only input, and are checked by the test harness

A command may declare `examples`, each `{ description, input }`, where `input` is typed `NoInfer<z.input<…>>` from the command's `input` shape, the same type `next()` uses ([ADR 0013](0013-next-names-its-target-by-command-path-and-types-it-through-the-input-export.md)). No command is required to have one. The source made examples mandatory for "public business commands", but the framework cannot tell which commands those are, and a required field gets filler such as `{ id: 'x' }`, which is worse than none because agents copy examples verbatim. Requiring them by type in `defineCli` would also have to read each command's `default` export, the path that brings back TS7022. An Example holds input only: an Example with `--yes` on a `destructive` command would be copied and run, and that would defeat Confirmation ([ADR 0002](0002-execution-declares-business-effect-statically-and-confirm-not-risk.md)).

## Considered Options

- Examples required for every leaf command, or for `write`/`destructive` commands: `effect` does not mark the commands that most need an example (a `read` with a complex input does), and enforcement produces filler.
- Bare input objects, as in the source: two examples with different purposes look alike; `description` is what an agent chooses by.
- A `flags` field typed by the command's `execution` (`dryRun` only with `plan`, `yes` only with `confirm`, `fields` only on Collections): deferred; it can be added later without breaking anything.
- An Example with no argv form failing at render or being dropped from `--help`: a Discovery flag must not fail, and dropping it would hide the Example without telling anyone.

## Consequences

- `--help` lists the Examples in declaration order as `# <description>` followed by the full command line. The leaf `--schema` carries `examples: [{ description, input }]` beside `input`, `output` and `execution`, because those keys match the Input document. Examples appear nowhere else: not in `--context`, group indexes or Skill sources.
- The argv renderer is total. When an Example's input holds a value with no argv form (`null`, an empty array; [ADR 0006](0006-each-field-has-one-argv-form-and-sources-never-override.md)), the whole command renders as `--input -` with a quoted heredoc. `next()` renders the same way. Rendered command lines are Bash, the documented shell; the leaf `--schema` keeps each Example's `input` as data, so an agent on another shell can build the call itself.
- `checkCli` ([ADR 0017](0017-app-rules-are-enforced-by-types-and-the-test-harness-not-by-lint.md)) parses each Example with the pure Zod phase, which catches refinements the type cannot see. It also renders the Example to argv, binds it back and compares the result with the original input. It does not resolve Resource types, so example paths need not exist. Problems are keyed by Command path and Example index. `defineCommand` does no Example work, so a lazily loaded command pays nothing per Run.

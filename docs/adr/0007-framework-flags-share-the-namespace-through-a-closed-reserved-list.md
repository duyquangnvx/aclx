# Framework flags share the namespace through a closed list of reserved names

Framework flags keep their plain names (`--output`, `--yes`, `--limit`) in the same namespace as the flags an app's input fields bind to, and a closed list of reserved names keeps the two apart: `help schema context version input output value fields format limit cursor all timeout profile yes dry-run idempotency-key verbose debug`, and every name starting with `no-`. A name is reserved on every command, including one that lacks that flag, so a flag means one thing across a CLI and changing a command's output kind never breaks its input. Framework commands live under one reserved root group, `self`, and the only reserved alias is `-h`. We chose plain names over a prefix because models already know `--output` and `--yes`, while a prefix is one more thing an agent must learn per CLI.

## Considered Options

- A prefix on framework flags (`--x-output`): no collision ever, but unfamiliar flags and more tokens on every call.
- A prefix on app flags: breaks the one-rule key-to-flag binding of ADR 0006.
- Reserving a name only on commands that have the flag (`--limit` only on collections): more names for apps, but one flag could mean two things in one CLI, and turning an output into a collection would break existing input.
- Framework commands as separate root names (`skills`, `update`): each new framework command would take another name from apps.
- Reserving `-v`, `-y` or `-o`: `-v` is ambiguous between version and verbose, and agents use long names anyway.

## Consequences

- The list holds only names the framework uses. A direction that adds a Framework flag reserves its name then; a name kept for a feature without a design takes it from every app and may never be used.
- Reserving `no-` means no input key can bind to a flag that reads as the negation of a boolean field's `--no-<flag>` ([ADR 0006](0006-each-field-has-one-argv-form-and-sources-never-override.md)).
- Positional fields bind to no flag and are not checked; `--<field>-file` flags from `cli.file` are.
- One `as const` list feeds both checks: a type error at `defineCommand` and `defineCli` naming the colliding flag, and a runtime throw at the same calls; no separate lint step.
- Framework flags are accepted at any position before `--`.
- `timeout` is reserved because every command takes `--timeout`, the commands under `self` included ([ADR 0020](0020-a-run-is-stopped-through-one-signal-and-the-framework-names-the-cause.md)). An app that limits its own requests names that input something else, such as `requestTimeout`.
- `profile` is reserved on every CLI, also on one without Settings, where the flag never applies ([ADR 0021](0021-an-app-declares-its-settings-and-a-profile-keeps-their-values.md)). An app that declares its first Setting later so has no input to rename, and a mistaken `--profile` fails with the reason rather than as an unknown flag. An app whose input is a profile of its own names it after what it is, such as `userProfile`.
- A reserved flag passed to a command that lacks it fails with its own error saying why it does not apply, not as an unknown flag. `--yes` is the exception: every command accepts it, and it does nothing where no Confirmation is needed, since agents pass it defensively and it cannot cause harm there. `--dry-run` on a command without `plan` still fails, because ignoring it would run the command for real.

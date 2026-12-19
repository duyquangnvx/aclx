---
"@aclx/core": minor
---

Reserve Framework flag names. An input key that binds to a Reserved name (`help schema context version input output value fields format limit cursor all yes dry-run idempotency-key verbose debug`, the placeholders `stream timeout interactive profile confirm from`, or any flag starting with `no-`), the alias `h`, a command name that is not lower-case kebab, and the root command `self` are type errors naming the problem and throws at `defineCommand` or `defineCli`; positional keys are not checked. An input key that starts with a capital is rejected the same way. `--yes`, `--verbose`, `--debug` and `--format json` are accepted at any position before `--` on every command; any other Reserved name on a command that lacks it fails as `INVALID_INPUT` kind `not_applicable` saying why. A value-taking flag no longer consumes `--`, which always ends the flags.

To upgrade: rename an input key that binds to a Reserved name or starts with a capital, any alias `h`, and any command named `self` or not in lower-case kebab.

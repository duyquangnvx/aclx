---
"@aclx/core": minor
---

Add `cli.secret`, which keeps a text field of a command's input off the command line. `cli: { secret: ["password"] }` gives the field the flag `--password-file <path|->` and no flag that takes the value; the Input document takes it under its key. One line ending at the end of the file is removed. `--password <value>` is `INVALID_INPUT` and names the flag to use. `--help` and `--schema` show only the file form, and `--schema` marks the field `writeOnly`.

The framework repeats such a value in nothing it writes. The messages of issues and the errors that `--debug` prints have `***` in its place, and a suggested command that would need or hold it is dropped with a `NEXT_FAILED` warning. What the app returns or prints itself is not covered. `docs/commands.md` describes it.

The issue for an unknown flag with a value, such as `--pasword=x`, now names only the flag, on every command.

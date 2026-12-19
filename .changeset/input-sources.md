---
"@aclx/core": minor
---

Take input from an Input document, file flags and stdin. `--input <path>` or `--input -` reads a JSON object under the input schema's keys (inline JSON is always a path); it merges with argv field by field, and `null` or an empty array can be passed only this way. `cli.file` names string fields that gain `--<field>-file <path|->`, read into a string before the parse; naming a field that is not a string or is positional is a type error and throws at `defineCommand`. No source overrides another: `--input` and argv giving one field, `--x` with `--x-file`, or two arguments reading stdin fail as `INVALID_INPUT` kind `source_conflict`, a file that cannot be read is kind `unresolvable`, and an unknown field in the document is kind `invalid`. stdin is read only when exactly one argument names `-`. `testCli(cli, { stdin, cwd })` sets the fake Host's stdin text and working directory.

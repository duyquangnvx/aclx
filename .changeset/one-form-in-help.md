---
"@aclx/core": patch
---

`--help` names the form that a flag takes. For a nullable text field, or a union whose members are all text or all numbers, it said JSON text, and a caller that followed it sent the quotes as part of the value. A list of objects now says that it takes JSON text, and so do a list that may be `null` and choices that mix text, numbers or `null`, whose flags always wanted it. The description and the default of a schema inside `.nullable()` are shown too.

A field whose schema has an `id` in `.meta()` binds as the same schema without it: text takes plain text and no longer JSON text, a list repeats its flag, and either may be a positional; text may also be in `cli.file` or `cli.secret`, or be a Setting. `--help` shows the description and the choices behind the `id`. A handler can return an issue about a place below a field whose `id` holds a `/` or a `~`; it ended in a crash.

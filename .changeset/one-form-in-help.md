---
"@aclx/core": patch
---

`--help` names the form that a flag takes. For a nullable text field, or a union whose members are all text or all numbers, it said JSON text, and a caller that followed it sent the quotes as part of the value. A list of objects now says that it takes JSON text, and so do a list that may be `null` and choices that mix text, numbers or `null`, whose flags always wanted it. The description and the default of a schema inside `.nullable()` are shown too.

A field whose schema has an `id` in `.meta()` binds as the same schema without it. Text takes plain text and no longer JSON text, a list repeats its flag, and a boolean is a switch: `--gift`, `--no-gift` or `--gift=true`, and no longer `--gift true`. Such a field may be a positional; text may also be in `cli.file` or `cli.secret`, and any of them but a list may be a Setting. `--help` shows the description and the choices behind the `id`. A handler can return an issue about a place below a field whose `id` holds a `/` or a `~`; it ended in a crash.

To upgrade, change the callers of a field with such an `id`. `--order '"o_1"'` becomes `--order o_1`, and `--tag '["a","b"]'` becomes `--tag a --tag b`. The old form of a text or of a list of text does not fail: its quotes and brackets arrive as part of the value.

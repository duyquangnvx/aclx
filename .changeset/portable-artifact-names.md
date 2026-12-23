---
"@aclx/core": minor
---

An Artifact name that Windows refuses is now refused on every system, so an app tested on macOS or Linux does not first fail on Windows: a name with `*`, `?`, `"`, `<`, `>` or `|`, one that ends with a space or a `.`, and `CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9` and `LPT1` to `LPT9` in any case, with or without an extension. A literal name is a type error, now also for a `:`, and the message of the thrown error says which rule the name breaks.

To upgrade: choose another name in `t.file({ name })`, `content.bytes()` or `content.base64()`. An output field or a command whose key gives such a name, such as `aux`, needs a `name` of its own.

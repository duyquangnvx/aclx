---
"@aclx/core": minor
---

Free the names `stream`, `timeout`, `interactive`, `profile`, `confirm` and `from`, which were reserved for features the framework does not have. An input key may now bind to `--profile` or `--from`, and a command without such a field reports the flag as `unknown_flag` instead of `not_applicable`.

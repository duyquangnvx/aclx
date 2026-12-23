---
"@aclx/core": minor
---

A command's `run` and `plan` may now return `fail("INVALID_INPUT", { issues })`, without declaring the code, for input that only they can judge. Each issue is `{ path, message }`, a path into the command's input, or `{ flag: "cursor", message }` on a paginated Collection. The failure is written as the framework's own `INVALID_INPUT`: exit code 2, `outcome` `not_applied`, `recovery` `correct_input`, and each message after the field's argv form. The new type `InvalidInput` names what it returns. Reporting such input used to end as `INTERNAL`, which advised `retry` on a `write` whose Idempotency is `natural`.

---
"@aclx/core": minor
---

The `retryAfterMs` of `RATE_LIMITED` is now `number | null`, where `null` says that the service named no time. This is a breaking change.

To upgrade: pass `null` to `fail("RATE_LIMITED", { retryAfterMs })` where you made a number up, and handle `null` where you read `error.details.retryAfterMs`, such as in a test or in a script that waits.

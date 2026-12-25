---
"@aclx/core": minor
---

A failure of a `natural` command that may have changed something now advises what its Error code calls for, and no longer `retry` for every code: `AUTH_REQUIRED`, `PERMISSION_DENIED` and `USER_ACTION_REQUIRED` give `manual`, `NOT_FOUND` gives `none`, `CONFLICT` gives `reconcile` and `AMBIGUOUS` gives `correct_input`. `RATE_LIMITED` and `UNAVAILABLE` still give `retry`. `INTERNAL` and `ARTIFACT_WRITE_FAILED` give `reconcile`, because a command whose result breaks its schema fails on every repeat. The advice of a `keyed` command and of one whose Idempotency is `none` stays the same.

To upgrade: change the tests that expect `retry` for these codes. Where a repeat does help, pass `strategy: "retry"` to `fail()`.

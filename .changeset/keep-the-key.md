---
"@aclx/core": minor
---

A failure of a `keyed` command that was given a key keeps `retry_same_key` once something may have changed, also when the handler passes `strategy: "manual"`, as `httpFail` does for a redirect. A caller that dropped its key could make the change twice. The framework also leaves out the `command` of such a failure, since the next call is the same one with the same key.

To upgrade: remove the branch that passes a `command` only without an `idempotencyKey`, and say in the message what a person has to do.

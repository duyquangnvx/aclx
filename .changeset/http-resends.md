---
"@aclx/core": minor
---

The client of `@aclx/core/http` sends a request again after a short outage, at most twice, when that cannot make a change twice. After a 429, a 408, a status in `notAppliedStatuses` or without a connection it sends every request again. After a lost reply or another 5xx it does so for a `read`, a `PUT`, a `DELETE` and a `write` with an `idempotencyKey`. `idempotent: true` or `idempotent: false` on a request says otherwise. The waits are about 250 ms and 1 s, or what `Retry-After` says up to 5 s in all, and `timeoutMs` covers all of it. A failure is returned at once when less time is left than the last try took. The message of a failure says how often the request was tried.

A failure with the reason `refused` always has the `outcome` `not_applied`. When a `write` is refused after a try that may have been carried out, such as a `DELETE` that lost its reply and then gets a 404, the failure is `unavailable` and `unknown`, and has the answer in `refusal`, whether the request lists it or not.

`docs/http.md` describes it. In a test, a reply with `Retry-After: 0` makes the client send the request again without a wait.

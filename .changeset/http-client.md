---
"@aclx/core": minor
---

Add `@aclx/core/http`, a client for the requests that a command sends to a service. `createHttpClient({ service, url, token, timeoutMs, signal })` makes one in the Dependencies factory. `service.read({ path, query, reply, refusals })` sends a GET and returns the reply, checked with a zod schema or read by a function of its bytes and headers, or a failure as a value. `httpFail` turns that failure into the `fail()` of the command, and `HTTP_ERRORS` holds the codes to declare for it: `AUTH_REQUIRED`, `UNAVAILABLE` and `RATE_LIMITED`. A command that does not declare them is a type error.

A request lists the refusals it expects, by status or by the `type` of a problem document (RFC 9457), and the handler gets them typed. A status that nobody listed, and a reply that cannot be read, end in `INTERNAL`. A redirect is not followed, and the message names the new address. Requests that change something are not covered yet. `docs/http.md` describes it.

The `retryAfterMs` of `RATE_LIMITED` is now `number | null`, where `null` says that the service named no time. This is a breaking change.

To upgrade: pass `null` to `fail("RATE_LIMITED", { retryAfterMs })` where you made a number up, and handle `null` where you read `error.details.retryAfterMs`, such as in a test.

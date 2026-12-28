---
"@aclx/core": minor
---

Add `@aclx/core/http`, a client for the requests that a command sends to a service. `createHttpClient({ service, url, token, timeoutMs, signal })` makes one in the Dependencies factory. `service.read({ path, query, reply, refusals })` is for a request that changes nothing, and `service.write({ method, path, body, idempotencyKey, reply, refusals })` for a POST, PUT, PATCH or DELETE that does. Both return the reply, checked with a zod schema or read by a function of its bytes and headers, or a failure as a value. `docs/http.md` describes the client.

**Failures.** `httpFail` turns a failure into the `fail()` of the command, and `HTTP_ERRORS` holds the codes to declare for it: `AUTH_REQUIRED`, `USER_ACTION_REQUIRED`, `UNAVAILABLE` and `RATE_LIMITED`. A command that does not declare them is a type error. The `outcome` says whether a write was made: `not_applied` when it certainly was not, such as after a 401 or without a connection, and `unknown` when it may have been, such as after a lost reply or a 5xx. `notAppliedStatuses: [503]` declares the server errors after which the service promises that it changed nothing. `httpFail(failure, { command })` suggests the command that checks an uncertain write, and `applied` or `partial` says what an earlier request of the same command has changed.

**Refusals.** A request lists the refusals it expects, by status or by the `type` of a problem document (RFC 9457), and the handler gets them typed. `readError` reads errors of another form. A client error that nobody listed, and a reply that cannot be read, end in `INTERNAL`. A redirect is not followed, and the message names the new address.

**Sending again.** After a short outage the client sends a request again, at most twice, when that cannot make a change twice. `idempotent: true` or `idempotent: false` on a request says so where the method does not. `Retry-After` is followed up to 5 seconds, and `timeoutMs` covers all tries. After a 401 the client asks `token` for a newer one with `{ refused }` and sends the request once more, a `write` too, so pass the `token` of the factory itself and not a function around it.

**Uploads.** A `body` is JSON, a `Uint8Array`, a `Blob` or a `FormData`. A Blob that `openAsBlob` of `node:fs` made is read while it is sent, alone or in a form. An answer that the service gives during the upload, such as a 413, counts also when it closes the connection right after it. `docs/uploads.md` describes this.

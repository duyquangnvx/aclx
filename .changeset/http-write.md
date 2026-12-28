---
"@aclx/core": minor
---

The client of `@aclx/core/http` sends requests that change something. `service.write({ method, path, body, idempotencyKey, reply, refusals })` sends a POST, PUT, PATCH or DELETE with a JSON body, and the `outcome` of a failure says whether the change was made: `not_applied` when that is certain, such as after a 401 or without a connection, and `unknown` when the request may have been carried out, such as after a lost reply or a 5xx. `createHttpClient({ notAppliedStatuses: [503] })` declares the server errors after which the service promises that it changed nothing.

`httpFail(failure, { message, command })` takes a message of the command, and the `next(path, input)` that checks an uncertain write. The command is left out when nothing changed. `read` can send a body with `method: "POST"`, for a service that searches that way.

`docs/http.md` describes it, and `docs/dependencies.md` no longer shows a client built on `fetch`.

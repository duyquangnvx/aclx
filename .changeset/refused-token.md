---
"@aclx/core": minor
---

The client of `@aclx/core/http` gets a newer token when the service answers with 401, and sends the request once more without a wait, a `write` too. It calls the `token` option again with `{ refused }`, the token that was refused, so pass the `token` of the Dependencies factory itself and not a function around it. A `token` that ignores the argument and gives the same token again still works: the 401 is then returned at once.

When no newer token helps, `httpFail` returns `AUTH_REQUIRED`, `UNAVAILABLE` when the server that renews the sign-in did not answer, or `USER_ACTION_REQUIRED` when a person has to do something else first, such as make the file of the sign-in writable. A `token` of the framework that rejects is now such a failure for every request, with the `outcome` `not_applied`. Before, it was thrown, and a `write` ended as `unknown` and without what the command had changed before.

`USER_ACTION_REQUIRED` is new in `HTTP_ERRORS`, and the `reason` of such a failure is `needs-person`.

To upgrade: remove your own code that sends a request of this client again after a 401.

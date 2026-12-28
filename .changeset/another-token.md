---
"@aclx/core": minor
---

`token()` takes the token that the service has just refused, and then gives a newer one: `await token({ refused })`. It gives the token that another command has stored meanwhile, or renews it, also when the refused one looks live. At most one renewal in a Run is caused by a refused token, and requests that are refused at the same time share it. The refused token is not given again in that Run. When there is no other token, `token()` rejects, with `AUTH_REQUIRED`, or with `UNAVAILABLE` when the server that renews it did not answer. The client of `@aclx/core/http` does this by itself, and `docs/signing-in.md` says what is left to do with an SDK.

`token()` without an argument works as before. A fake `token` in a test, such as `async () => "token"`, still fits its type.

---
"@aclx/core": minor
---

Add declared failures: `defineCommand` takes `errors: [...] as const` and an `execution` of `read`, or `write`/`destructive` with an Idempotency, and a handler returns `fail(code, details)` for a declared code. Only the codes a handler raises are declarable (`NOT_FOUND`, `AMBIGUOUS`, `CONFLICT`, `USER_ACTION_REQUIRED`, `AUTH_REQUIRED`, `PERMISSION_DENIED`, `RATE_LIMITED`, `UNAVAILABLE`); the framework's own codes are rejected by the types and at runtime. Every failure Envelope now comes from one closed catalog of Error codes with its exit code (1 business, 2 usage, 3 auth, 4 transient, 5 the CLI itself), an `outcome` set by the stage where it happened, and a `recovery.strategy` derived from the code, the outcome and the Idempotency, which `fail` may override. `--debug` writes a thrown error's message and stack to stderr before the `INTERNAL` Envelope.

To upgrade: a command module that fails to load is now `INTERNAL` with `outcome: "not_started"` instead of `"not_applied"`, and the type `Command` now takes its output, Execution and error codes as type arguments; use `LoadedCommand` for any command.

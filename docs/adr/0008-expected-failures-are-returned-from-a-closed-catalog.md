# Expected failures are returned from a closed catalog, and the framework derives outcome and recovery

A command declares the Error codes it may report (`errors: ['NOT_FOUND', 'CONFLICT'] as const`), and its handler returns `fail(code, details)` as a value; anything it throws is unexpected and becomes `INTERNAL`. Codes come from one closed catalog that the framework owns along with each code's `details` shape and exit code, so an agent learns one vocabulary for every CLI built on the framework. Every failure of a Run carries an `outcome`, set by the stage where it happened, and a `recovery.strategy` that the framework derives from the class, the outcome and the command's static Idempotency, so the advice that prevents duplicate writes never depends on each app remembering it. We chose returned failures over a thrown `CliError` because the caller must branch on them: the handler's type, `--schema` and the test harness then all know which failures a command can report.

## Considered Options

- Throwing a typed `CliError`: shorter in deep helpers, but the handler's type says nothing about which failures it reports, and `--schema` cannot list them.
- Codes the app defines, each attached to a framework class: more precise names, but every CLI grows its own vocabulary for agents to learn. The `{code}` shape leaves this open for later.
- `retryable: boolean` or an exit code that decides retries: a timeout before and after a commit gets the same flag and exit code, and a retry after the commit duplicates the write.
- Echoing the caller's own command back in `recovery.command`: input from stdin cannot be rendered back faithfully, and it tells the agent nothing it did not already know.

## Consequences

- Exit codes are coarse and sit below 64: 0 success, 1 business failure, 2 usage, 3 auth, 4 transient, 5 the CLI itself failed. Agents branch on `error.code`, never on the exit code alone.
- Every argv or input problem is `INVALID_INPUT` with one issue per problem, tagged by `kind` (`not_applicable` is how a reserved flag on a command that lacks it fails); there is no separate code per flag problem.
- `UNKNOWN_OUTCOME` and a timeout code do not exist: a timeout is `UNAVAILABLE` with `cause: 'timeout'` and `outcome: 'unknown'`.
- A rule a code fixes for itself (such as `OUTPUT_LIMIT_EXCEEDED` in [ADR 0009](0009-an-oversized-result-fails-and-is-kept-never-truncated-or-reshaped.md)) takes precedence over the strategy derived from outcome and Idempotency.
- A `recovery` that carries a command gives it three ways: `command`, rendered for Bash, the documented shell; `argv`, the full argument vector starting with the binary's name; and `stdin`, the Input document as a JSON value, present only when the command reads it through `--input -`. An agent on another shell builds the call from `argv` and `stdin`.
- A handler may override the strategy or add a `command` built with `next(path, input)` ([ADR 0013](0013-next-names-its-target-by-command-path-and-types-it-through-the-input-export.md)), but `fail`'s type rejects `retry` once the outcome is not `not_started`/`not_applied` on a command whose Idempotency is not `natural`.
- `INTERNAL` never carries the thrown message, which may hold secrets; it reaches stderr only with `--debug`.
- `OUTPUT_LIMIT_EXCEEDED` (exit 2, `details: { size, limit, envelope }`) is raised only by the framework, when a success Envelope exceeds the Output budget ([ADR 0009](0009-an-oversized-result-fails-and-is-kept-never-truncated-or-reshaped.md)).
- A command declares, and `fail` takes, only the codes a handler raises: `NOT_FOUND`, `AMBIGUOUS`, `CONFLICT`, `USER_ACTION_REQUIRED`, `AUTH_REQUIRED`, `PERMISSION_DENIED`, `RATE_LIMITED` and `UNAVAILABLE`. The framework's own codes (`UNKNOWN_COMMAND`, `INVALID_INPUT`, `CONFIRMATION_REQUIRED`, `OUTPUT_LIMIT_EXCEEDED`, `INTERNAL`, `ARTIFACT_WRITE_FAILED`) are rejected by the types and at runtime.

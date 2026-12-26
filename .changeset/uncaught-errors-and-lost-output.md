---
"@aclx/core": minor
---

An error that nobody handles no longer costs the caller the Envelope. It is a promise that rejects while nothing awaits it, an `error` event without a listener, or a throw in a timer callback. Node ended the process for it, with a raw stack and exit code 1. The framework now treats it as a throw: it stops the Run through `signal` and reports `INTERNAL` with exit code 5 and the `outcome`. A success that the handler returns after it is `INTERNAL` too, while a `fail()` keeps its `outcome`, message and suggested command. While the Dependencies are disposed the result stands, with the new `UNCAUGHT_ERROR` warning. After the Envelope the error ends the process with the exit code it has.

When nobody reads stdout any more, as in `… | head -1`, the exit code is 141, where the caller got an `EPIPE` stack and exit code 1. stderr stays empty when nothing changed. When something may have changed, it holds the new Error code `STDOUT_CLOSED`, with `outcome: "applied"`, so that the caller does not repeat a write whose answer was lost. A stream for `--output -` is stopped through `signal`. Any other error of stdout, such as a full disk, is `ARTIFACT_WRITE_FAILED`. A file that took only a part of the answer used to give exit code 0. When stderr cannot be written, the exit code stays that of the answer.

This breaks one thing: `STDOUT_CLOSED` joins `ErrorCode`, the failures of a typed run, the root `--schema`, and the `--schema` of each command that can change something.

To upgrade: add `STDOUT_CLOSED` where you handle every Error code, such as a `switch` that must be exhaustive. Remove a listener of your own for `uncaughtException`, `unhandledRejection` or the `error` event of stdout that was there to keep the Envelope.

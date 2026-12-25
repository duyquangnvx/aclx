---
"@aclx/core": minor
---

Every command accepts `--timeout`, such as `--timeout 30s`, which limits how long the Run may take. `run`, `plan` and the Dependencies factory receive `signal`, an `AbortSignal` that is aborted when the time is up. Pass it to whatever they wait for.

A Run that is stopped fails with the new Error code `DEADLINE_EXCEEDED`, exit code 4 and `details: { timeoutMs }`. The framework puts that code in place of the one the handler returned or of a thrown error, and keeps the handler's `outcome`, message and suggested command. A handler that succeeds after the Deadline keeps its success. In `testCli`, a typed run takes `timeout` in `flags`.

A Run that ignores `signal` is answered too. 500 ms after the Deadline the framework stops waiting, reports `DEADLINE_EXCEEDED` with the `outcome` of the stage the Run was in, and ends the process once the Envelope is written out. It does not dispose the Dependencies then. When only their disposal takes longer, the result stands with a `DISPOSE_FAILED` warning. The process of a Run that finished by itself still ends by itself.

This breaks two things:

- `timeout` is a Reserved name. An input field that binds to `--timeout` is a type error, and `defineCommand` throws.
- `DEADLINE_EXCEEDED` joins the Error codes of every command in `--schema`, and `ErrorCode` and the failures of a typed run.

To upgrade: rename an input field called `timeout`, for example to `requestTimeout`, or make it a positional. Add `DEADLINE_EXCEEDED` where you handle every Error code, such as a `switch` that must be exhaustive.

---
"@aclx/core": minor
---

Every command accepts `--timeout`, such as `--timeout 30s`, which limits how long the Run may take. `run`, `plan` and the Dependencies factory receive `signal`, an `AbortSignal` that is aborted when the time is up. Pass it to whatever they wait for.

A Run that is stopped fails with the new Error code `DEADLINE_EXCEEDED`, exit code 4 and `details: { timeoutMs }`. The framework puts that code in place of the one the handler returned or of a thrown error, and keeps the handler's `outcome`, message and suggested command. A handler that succeeds after the Deadline keeps its success. In `testCli`, a typed run takes `timeout` in `flags`.

A Run that ignores `signal` is answered too. 500 ms after the Deadline the framework stops waiting, reports `DEADLINE_EXCEEDED` with the `outcome` of the stage the Run was in, and ends the process once the Envelope is written out. It does not dispose the Dependencies then. When only their disposal takes longer, the result stands with a `DISPOSE_FAILED` warning. The process of a Run that finished by itself still ends by itself.

The Timeout also covers what comes after the handler. `--all` asks for no further page after the Deadline. A file for `--output <path>` or an Artifact is finished within those 500 ms, or does not appear at all. With `--output -`, bytes, files on disk and complete lists are sent within the 500 ms too. Of a stream that the handler returned nothing more is sent after the Deadline, and the failure goes to stderr. Make a stream you return fail when `signal` is aborted: one that just ends looks complete.

`--output -` now sends no faster than the caller reads stdout, so a returned stream no longer has to fit in memory.

Temporary pages of `--all --output -` that cannot be removed no longer fail a Run that has sent every item. They give the `CLEANUP_FAILED` warning, as other temporary files do.

This breaks two things:

- `timeout` is a Reserved name. An input field that binds to `--timeout` is a type error, and `defineCommand` throws.
- `DEADLINE_EXCEEDED` joins the Error codes of every command in `--schema`, and `ErrorCode` and the failures of a typed run.

To upgrade: rename an input field called `timeout`, for example to `requestTimeout`, or make it a positional. Add `DEADLINE_EXCEEDED` where you handle every Error code, such as a `switch` that must be exhaustive.

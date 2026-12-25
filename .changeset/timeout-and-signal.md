---
"@aclx/core": minor
---

Every command accepts `--timeout`, such as `--timeout 30s`, which limits how long the Run may take. Ctrl+C (SIGINT) and SIGTERM stop a Run in the same way, where they used to end the process without an Envelope. `run`, `plan` and the Dependencies factory receive `signal`, an `AbortSignal` that is aborted in all these cases. Pass it to whatever they wait for.

A Run that is stopped fails with one of two new Error codes. `DEADLINE_EXCEEDED` has exit code 4 and `details: { timeoutMs }`. `CANCELLED` has `details: { signal }` and exit code 130 after SIGINT or 143 after SIGTERM, and it never advises `retry`. The framework puts the code in place of the one the handler returned or of a thrown error, and keeps the handler's `outcome`, message and suggested command. A handler that succeeds after that keeps its success. In `testCli`, a typed run takes `timeout` in `flags`, and the run option `interrupts` lets a test send SIGINT or SIGTERM to one Run.

A Run that ignores `signal` is answered too. 500 ms later the framework stops waiting, reports the same code with the `outcome` of the stage the Run was in, and ends the process once the Envelope is written out. It does not dispose the Dependencies then. When only their disposal takes longer, the result stands with a `DISPOSE_FAILED` warning. The process of a Run that finished by itself still ends by itself.

This also covers what comes after the handler. `--all` asks for no further page once the Run is stopped. A file for `--output <path>` or an Artifact is finished within those 500 ms, or does not appear at all. With `--output -`, bytes, files on disk and complete lists are sent within the 500 ms too. Of a stream that the handler returned nothing more is sent, and the failure goes to stderr. Make a stream you return fail when `signal` is aborted: one that just ends looks complete.

Once a Run is stopped, an error that nobody handles, such as the rejection of a second request that follows `signal`, costs neither the Envelope nor the exit code. `--debug` prints it when it comes before the Envelope.

`--output -` now sends no faster than the caller reads stdout, so a returned stream no longer has to fit in memory.

Temporary pages of `--all --output -` that cannot be removed no longer fail a Run that has sent every item. They give the `CLEANUP_FAILED` warning, as other temporary files do.

This breaks three things:

- `timeout` is a Reserved name. An input field that binds to `--timeout` is a type error, and `defineCommand` throws.
- `DEADLINE_EXCEEDED` and `CANCELLED` join the Error codes of every command in `--schema`, and `ErrorCode` and the failures of a typed run.
- The root `--schema` gives each Error code `exitCodes`, a list, in place of `exitCode`, because `CANCELLED` has two.

To upgrade: rename an input field called `timeout`, for example to `requestTimeout`, or make it a positional. Add `DEADLINE_EXCEEDED` and `CANCELLED` where you handle every Error code, such as a `switch` that must be exhaustive. Read `exitCodes` where you read `exitCode` from the root `--schema`.

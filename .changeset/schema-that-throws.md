---
"@aclx/core": patch
---

A `.refine()` or `.transform()` that throws in `output`, `planOutput` or the item schema of a Collection is `INTERNAL` with exit code 5 and an `outcome`. So is a result that JSON cannot carry, such as a BigInt under `z.unknown()`. The CLI ended with a stack trace and exit code 1, and its caller did not learn that the change was made. A `toJSON` in a result is now called once, not twice. A schema with an asynchronous check now says so in `thrown` and under `--debug`, and `checkCli` reports an Example whose input schema throws instead of rejecting. An object that throws when it is read, returned by `plan`, `run` or the Dependencies factory, is `INTERNAL` too, and Dependencies whose `[Symbol.asyncDispose]` cannot be read give the warning `DISPOSE_FAILED`. Both ended the CLI without an Envelope. `--context` answers with the warning `CONTEXT_FAILED` and `app: null` when the `context` of a CLI returns a value that JSON cannot carry.

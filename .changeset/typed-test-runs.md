---
"@aclx/core": minor
---

Add typed test runs. After `declare module '@aclx/core' { interface Register { cli: typeof cli } }`, `testCli(cli).run('close', { id })` takes a Command path of the registered CLI and its Input document's wire type (optional when no field is required), renders it to argv by the Binding rules and runs it through the same pipeline; a value with no argv form, such as `null` or an empty array, makes the whole call `--input -` with the document on stdin. Its result's `envelope` is typed by the command, with `error` narrowed by `code` over the declared and framework codes. `assertOk(result)` and `assertFail(result, code)` narrow the result and throw a plain `Error`. Runs are hermetic: an empty `env`, empty stdin, a fixed clock with `runId`s drawn from it, a non-TTY Host and a fresh working directory under the OS temporary directory, removed by `await using` or `client[Symbol.asyncDispose]()`; each can be set per client or per Run (`env`, `stdin`, `cwd`, `now`, `tty`). A Run whose handler writes to the real stdout or calls `console.log` fails as `INTERNAL` with `thrown` reporting the Stray output; `run(cli)` never patches the console.

To upgrade: `testCli`'s default working directory is no longer `/`; pass `cwd` to keep a fixed one.

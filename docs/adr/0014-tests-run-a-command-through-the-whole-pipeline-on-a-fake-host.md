# Tests run a command through the whole pipeline on a fake Host

The runtime reads and writes everything outside the CLI's code through a Host (arguments, standard streams, environment, working directory, clock, `runId` generation, exit code) and never calls `process.exit`. The root export `run(cli)` runs a CLI on the real process; `@aclx/core/testing` runs it on a fake one, in-process, through the same pipeline: Binding, the Zod parse, Resource resolution, the handler, output validation, the Envelope, the Output budget and the exit code. Its typed form `run('issue close', { id })` renders the input to argv with the renderer `next()` uses ([ADR 0013](0013-next-names-its-target-by-command-path-and-types-it-through-the-input-export.md)), so no test takes a shortcut that the shell does not. We chose this over calling the handler directly because the contract an agent depends on (which argv forms parse, which code a failure carries, what reaches stdout and with which exit code) lives in the stages a direct call skips.

## Considered Options

- Calling the handler with parsed input: fastest and simplest, but it tests none of Binding, output validation, the budget or the exit mapping, and the developer must build Sources by hand.
- A typed run that enters after Binding: no argv rendering, but a second entry into the pipeline whose behaviour can drift from the shell's.
- Spawning the built binary: the most faithful, but slow, needs a build before every test, and cannot be typed.
- Only an argv form: faithful, but neither the Command path nor the input nor the result is typed.

## Consequences

- A CLI's definition module must not run on import: `defineCli` only returns a value, and the bin file is `await run(cli)`, which sets `process.exitCode`.
- `testCli(cli, options?)` returns a disposable client whose `run` takes either argv (`string[]`, untyped result) or a Command path from `Register` and the input as the Input document's type (wire types: a path for a `t.file()` field, not a Source); input is optional only when no field is required.
- A result holds `exitCode`, `stdout`, `stderr`, the Envelope (typed: `data` by the command's output with Resource types as `FileRef`, `error` narrowed by `code` over the declared codes plus the framework's), `artifacts` and, for `INTERNAL` only, `thrown`, the original error, kept outside the Envelope so the wire never carries it. The Envelope is `null` when stdout carries text or a Payload (`--help`, `--version`, `--value`, `--output -`); `--value` keeps only its runtime check.
- Defaults are hermetic and deterministic: a temporary Workspace removed on dispose, config and cache directories inside it, an empty `env`, that directory as `cwd`, empty stdin, a fixed clock and `runId`s drawn from it, a non-TTY Host; each can be overridden per client or per run. Shipped resources resolve from `options.packageRoot`, by default the nearest `package.json` above the test runner's working directory.
- A run fails when the handler writes to the real process's stdout or calls `console.log`, and the result reports it as Stray output; the globals are patched only for the run ([ADR 0017](0017-app-rules-are-enforced-by-types-and-the-test-harness-not-by-lint.md)).
- The subpath exports only `testCli`, `checkCli`, `assertOk`, `assertFail` and the result and option types; the assertions narrow and throw a plain `Error`, so the module stays test-runner-agnostic and takes no dependency.
- Result types reach the target's `default` export; a prototype (TS 7.1.2 and 5.9.3) with self and mutual `next()` references showed no TS7022, since test files sit outside the handlers' inference.
- The Host stays internal; the Dependencies factory sees only `{ env, cwd, dirs, warn }` from it, and `testCli`'s `deps` option replaces that factory ([ADR 0019](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md)).

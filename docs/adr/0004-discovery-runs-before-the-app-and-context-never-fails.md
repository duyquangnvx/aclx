# Discovery runs before the app, and `--context` never fails

Discovery flags (`--help`, `--schema`, `--context`, `--version`) are handled on a fast path before the app and its plugins initialise, skip validation of the other arguments, never run a handler and never touch the Workspace. `--context` always exits 0 with an empty stderr, works offline without auth or config, and resolves paths from the executable's package, because Claude Code runs it from a skill's `` !`cmd` `` line, where a non-zero exit aborts the whole skill and stderr is injected into it; a CLI whose API key or plugin is broken must still let the agent find its docs. `--help` and `--version` print text, the only exception to "stdout carries an Envelope": help is read, and `--schema` is its machine-readable form.

## Considered Options

- `--context` through the normal command pipeline: one code path, but any init failure would take the skill down with it.
- `--help` as an Envelope `{ok, data: {text}}`: consistent, but harder to read and unlike the help every model has seen.
- `--docs` and `--changelog` flags beside `--context`: two sources for one fact.

## Consequences

- A developer's `--context` extension is a synchronous, pure function returning JSON, declared on the CLI definition; if it throws, or returns a value that JSON cannot carry, its field is `null` and `meta.warnings` gets a `CONTEXT_FAILED` warning with a fixed message, never the thrown one, which may hold secrets.
- `--context` lists under `environment` each variable the CLI's Settings are read from and `<BIN>_PROFILE`, with its description and whether it is required ([ADR 0021](0021-an-app-declares-its-settings-and-a-profile-keeps-their-values.md)), and `<BIN>_TOKEN`, never as required, for an app that needs a Sign-in ([ADR 0022](0022-an-apps-commands-need-a-sign-in-that-the-framework-checks.md)). It takes them from the declaration and reads neither a value nor a Profile, so a wrong environment or a broken file cannot make it fail.
- `--context` reports no Workspace, config or cache directories: it describes the installed CLI and must not depend on the working directory.
- `environment` is a reserved key of the CLI context. An app that returns it is refused by the types. At runtime its field is `null` with a `CONTEXT_FAILED` warning, because `--context` never fails; `checkCli` reports the warning before a release.
- `update` is a reserved key of the CLI context; update checks come after the MVP.

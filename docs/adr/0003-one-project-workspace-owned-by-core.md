# Artifacts live in one project Workspace owned by core

A command that writes files puts them in a single place: `.<bin>/artifacts/<runId>/<name>` under the Workspace, which sits at the git root when the working directory is inside a repository, at the working directory otherwise, and at `<BIN>_WORKSPACE` when that is set. Core owns this store; there is no second location that appears only when a workspace extension is installed. The source design split a basic core file writer from an `@aclx/workspace` package; we merged them because an agent would have to know which packages a CLI installed to predict where its files land, and the OS temp directory loses files the agent still needs and hides them behind opaque paths.

## Considered Options

- Workspace in the working directory: every subdirectory an agent runs from grows its own `.<bin>/`.
- Walk up to the nearest existing `.<bin>/`: where files land depends on where the CLI first ran.
- Core writes to the OS temp directory, `@aclx/workspace` adds the project store: two locations, chosen by installed packages.
- Flat `artifacts/<name>-<random>.<ext>`: loses the developer's file name and the grouping of one run's files.

## Consequences

- The Workspace is created on the first write, with a `.gitignore` of `*` inside it, so discovery and `read` commands without Artifacts never leave a directory behind and the project's own `.gitignore` is never edited.
- Files are written to `.<bin>/tmp/<runId>/` and renamed into place so an agent never reads a partial file. Each Run has its own time-sortable `runId`, even when several Runs belong to the same Operation ([ADR 0020](0020-operation-identity-across-runs.md)). A Run removes only its own temporary directory, never the whole `tmp/`; when that removal fails, the Run keeps its result and adds a `CLEANUP_FAILED` warning, because leftover temporary files must not hide whether the write itself happened.
- Nothing deletes Artifacts automatically in the MVP: a file the agent was told about stays until someone removes it.
- A File reference carries an absolute path, so it stays valid after the agent changes directory.

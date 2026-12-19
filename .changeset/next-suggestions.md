---
"@aclx/core": minor
---

Add `next(path, input)` to suggest the command to run after a failure: `return fail("CONFLICT", { command: next("reopen", { id }) })`. The path is a leaf Command path of the registered CLI and the input is typed through the target module's `input` export, so commands can suggest themselves or each other. On the failure path only, the framework loads the one target, checks its input and renders it: `recovery` gains `command` (a Bash line), `argv` (starting with the binary's name) and, when the input renders as `--input -`, `stdin` (the Input document, sent through a quoted heredoc in `command`). A suggestion it cannot render keeps the failure's code and strategy, drops the command and adds a `NEXT_FAILED` warning. `Json` is now exported with the failure types.

To upgrade: every command module must `export const input` and pass that same object to `defineCommand`, including a command with no input (`export const input = {}`); `defineCli` names every Command path that does not. `testCli` names every path whose `input` export has a different type from the one passed to `defineCommand`. A loader's `default` export is typed `unknown` in `CommandLoader` and checked when the command loads.

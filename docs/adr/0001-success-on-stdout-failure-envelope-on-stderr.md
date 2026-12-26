# Success goes to stdout, the failure Envelope to stderr

stdout carries only a successful result: an Envelope `{ok:true, data|plan, next?, meta}` as one compact JSON line, or the Payload when `--value` or `--output -` asks for it. A failure leaves stdout empty, writes `{ok:false, error, meta}` as one JSON line to stderr and exits non-zero. There are two exceptions, both in [ADR 0020](0020-a-run-is-stopped-through-one-signal-and-the-framework-names-the-cause.md). `--output -` sends a Payload piece by piece, so when the stream fails, or the Run is stopped while it sends, stdout keeps the part that was sent. And when the reader of stdout is gone and nothing changed, the exit code 141 says so without an Envelope. stderr is otherwise empty unless the caller turns on diagnostics; warnings travel in `meta.warnings`. We chose this over Incur's errors-on-stdout because a failure on stdout feeds the next command in a pipe: `id=$(cli x --value id)` would capture error text, and `cli x | jq .data.id` would print `null` with exit 0.

A success holds `next` only when the command's work goes on elsewhere after the Run: one suggested command, in the form Recovery uses (the Bash line, the `argv` and, when needed, the `stdin`), that asks about that work. A handler returns it with `pending(data, next(...))` ([ADR 0013](0013-next-names-its-target-by-command-path-and-types-it-through-the-input-export.md)). _Guidance_: a 202 response [ought to point to a status monitor](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.3).

## Considered Options

- Errors on stdout as `ok:false` (Incur): one stream to parse, but pipes and `$(...)` consume the failure as if it were data.
- Errors on stdout by default, on stderr only with `--value`: two rules for the agent to remember.
- A pending operation in the contract, with an ID and a state of its own, as in [AIP-151](https://google.aip.dev/151) and the [MCP Tasks extension](https://modelcontextprotocol.io/extensions/tasks/overview): the app's own ID already identifies the work, and a read command already reports its state.

## Consequences

- An agent can go by whether `next` is there: a success without it has no unfinished work the command knows of. A dry run never has it, since a plan starts nothing.
- `next` counts towards the Output budget ([ADR 0009](0009-an-oversized-result-fails-and-is-kept-never-truncated-or-reshaped.md)). `--value` and `--output -` write no Envelope, so they do not show it.
- `ok` stays in every Envelope even though each stream holds only one value of it, so a line stays self-describing when a harness merges stderr into stdout.
- Diagnostics (`--verbose`, `--debug`) share stderr with the failure Envelope only when the caller turned them on; the Envelope is always the last line.

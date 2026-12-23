# Success goes to stdout, the failure Envelope to stderr

stdout carries only a successful result: an Envelope `{ok:true, data|plan, meta}` as one compact JSON line, or the Payload when `--value` or `--output -` asks for it. A failure leaves stdout empty, writes `{ok:false, error, meta}` as one JSON line to stderr and exits non-zero. stderr is otherwise empty unless the caller turns on diagnostics; warnings travel in `meta.warnings`. We chose this over Incur's errors-on-stdout because a failure on stdout feeds the next command in a pipe: `id=$(cli x --value id)` would capture error text, and `cli x | jq .data.id` would print `null` with exit 0.

## Considered Options

- Errors on stdout as `ok:false` (Incur): one stream to parse, but pipes and `$(...)` consume the failure as if it were data.
- Errors on stdout by default, on stderr only with `--value`: two rules for the agent to remember.

## Consequences

- `ok` stays in every Envelope even though each stream holds only one value of it, so a line stays self-describing when a harness merges stderr into stdout.
- Diagnostics (`--verbose`, `--debug`) share stderr with the failure Envelope only when the caller turned them on; the Envelope is always the last line.

# Success goes to stdout, the failure Envelope to stderr

Success writes one compact JSON Envelope to stdout with `ok: true`, `meta` and [one of `data`, `plan` or `completion`](0034-discovery-and-delivery-for-continuations.md#declare-the-possible-successes). With `--value` or `--output -`, success writes only the Payload. A failure leaves stdout empty, unless `--output -` had already written Payload bytes ([ADR 0031](0031-history-failure-after-delivery-begins.md#payload-already-on-stdout)), writes `{ok:false, error, meta}` as one JSON line to stderr and exits non-zero. stderr is otherwise empty unless the caller turns on diagnostics; warnings travel in `meta.warnings`. We chose this over Incur's errors-on-stdout because a failure on stdout feeds the next command in a pipe: `id=$(cli x --value id)` would capture error text, and `cli x | jq .data.id` would print `null` with exit 0.

## Considered Options

- Errors on stdout as `ok:false` (Incur): one stream to parse, but pipes and `$(...)` consume the failure as if it were data.
- Errors on stdout by default, on stderr only with `--value`: two rules for the agent to remember.

## Consequences

- `ok` stays in every Envelope even though each stream holds only one value of it, so a line stays self-describing when a harness merges stderr into stdout.
- Diagnostics (`--verbose`, `--debug`) share stderr with the failure Envelope only when the caller turned them on; the Envelope is always the last line.

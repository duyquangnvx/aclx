# An oversized result fails and is kept, never truncated or reshaped

A command's success Envelope on stdout has an Output budget (16 KiB by default, set per CLI in `defineCli`); when the Envelope would exceed it, the framework writes the whole Envelope as an Artifact and fails with `OUTPUT_LIMIT_EXCEEDED`, whose details carry the size, the limit and a File reference to the saved Envelope. The shape of `data` then depends only on the declaration and the caller's flags, never on the size of the data, and a `write` command that already applied its change does not lose its result. The source leaned towards adaptive delivery (inline when small, a file when large) and preview truncation; we chose a failure because an agent that receives a different shape, or a cut-off list, can misread it as complete, while harnesses already cut long tool output silently (Claude Code at about 30 000 characters).

## Considered Options

- Adaptive `auto` delivery chosen by the framework at runtime: no failure, but every consumer of `data` must handle two shapes, and the shape changes as the data grows.
- Truncating the result and setting `meta.truncated`: the agent gets something, but a flag that is easy to miss on a list that looks complete.
- No budget: simplest, but a stray base64 string or an unpaged list floods the agent's context, or is cut by the harness with no signal.
- A budget per field as well as per Envelope: catches one long string earlier, but a thousand small fields still overflow; one budget on what reaches stdout is the one that matters.

## Consequences

- `--output` and `--value` are outside the budget: the caller chose how to receive the result.
- A developer who wants inline-or-file declares `z.union([z.string(), t.file()])` and chooses in the handler; the framework never picks.
- `meta.truncated` does not exist, since the framework never cuts a result.
- Recovery depends on the effect: a `read` command gets `correct_input` (narrow with `--fields`, `--limit`, `--value` or `--output`); a `write` or `destructive` one gets `none`, because the result is already saved and a rerun would repeat the change.

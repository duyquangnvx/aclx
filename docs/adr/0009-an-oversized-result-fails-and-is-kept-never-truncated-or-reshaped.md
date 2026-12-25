# An oversized result fails and is kept, never truncated or reshaped

A command's success Envelope on stdout has an Output budget (16 KiB by default, set per CLI in `defineCli`); when the Envelope would exceed it, the framework writes the whole Envelope as an Artifact and fails with `OUTPUT_LIMIT_EXCEEDED`, whose details carry the size, the limit and a File reference to the saved Envelope. The shape of `data` then depends only on the declaration and the caller's flags, never on the size of the data, and a `write` command that already applied its change does not lose its result. The source leaned towards adaptive delivery (inline when small, a file when large) and preview truncation; we chose a failure because an agent that receives a different shape, or a cut-off list, can misread it as complete, while harnesses already cut long tool output silently (Claude Code at about 30 000 characters).

## Considered Options

- Adaptive `auto` delivery chosen by the framework at runtime: no failure, but every consumer of `data` must handle two shapes, and the shape changes as the data grows.
- Truncating the result and setting `meta.truncated`: the agent gets something, but a flag that is easy to miss on a list that looks complete.
- No budget: simplest, but a stray base64 string or an unpaged list floods the agent's context, or is cut by the harness with no signal.
- A budget per field as well as per Envelope: catches one long string earlier, but a thousand small fields still overflow; one budget on what reaches stdout is the one that matters.

## Consequences

- The budget applies only to the Envelope of a Run, the `--dry-run` Envelope included, since a large plan floods the agent's context as a large result does. Discovery flags are outside it, because `--context` must never fail ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)) and a large CLI's `--schema` index may exceed it.
- `--output` and `--value` are outside the budget: the caller chose how to receive the result. `--output <path>` does not change a command's Effect, even though it overwrites the caller's file: the Effect counts business state ([ADR 0002](0002-execution-declares-business-effect-statically-and-confirm-not-risk.md)), and the path is how the caller chose to receive the result.
- `--output -` with `--all` on a paginated Collection spools the pages to a directory under the operating system's temporary directory, never the Workspace, which a Run without Artifacts does not create; the directory is removed when the Run ends, and stdout is written only after the last page, so a page that fails leaves it empty and memory stays bounded. Only a Run that is stopped while stdout is written leaves a part there ([ADR 0020](0020-a-run-is-stopped-through-one-signal-and-the-framework-names-the-cause.md)).
- A developer who wants inline-or-file declares `z.union([z.string(), t.file()])` and chooses in the handler; the framework never picks.
- `meta.truncated` does not exist, since the framework never cuts a result.
- Recovery depends on whether anything was applied, and this rule overrides the one derived from outcome and Idempotency ([ADR 0008](0008-expected-failures-are-returned-from-a-closed-catalog.md)): a `read` command and a `--dry-run` get `correct_input` (narrow with `--fields`, `--limit`, `--value` or `--output`, or narrow the input a plan covers); a `write` or `destructive` Run gets `none`, because the result is already saved and a rerun would repeat the change.

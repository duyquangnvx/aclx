# A history failure after the handler returns fails the Run and carries what the caller would lose

When a [tracked](0021-operation-history-follows-effect-and-intent.md) Run cannot record its business outcome or final Run status, it fails with [`HISTORY_UNAVAILABLE`](0027-operation-ownership-in-local-history.md#when-history-is-unavailable), even when the outcome is already durable. A success with a warning would hide that the stored Run still reads `running`, so the next agent must check its [Liveness](0023-run-status-and-operation-outcome.md#inspecting-an-unfinished-run) and is blocked while Liveness is `unknown`. stdout stays empty wherever the delivery mode allows. The failure reports both what this Run knows and what the next agent will find, and it keeps the result the caller would otherwise lose. For `ztask issue create`, that result holds the issue ID, which is the only evidence that distinguishes the created issue from one with the same title.

## Order of recording and delivery

The [interruption sequence](0023-run-status-and-operation-outcome.md#what-survives-interruption) persists the business outcome before delivery begins. If that write fails, stop before delivery: write no file and no stream. The final Run status is recorded at a point that depends on how the caller receives the result.

| Delivery          | Order                                                              | stdout when recording the final status fails |
| ----------------- | ------------------------------------------------------------------ | -------------------------------------------- |
| Envelope          | Prepare the Envelope, record the status, then emit                 | Empty                                        |
| `--value`         | Prepare the scalar, record the status, then write it               | Empty                                        |
| `--output <path>` | Write the caller's file, record the status, then emit the Envelope | Empty. The file is kept.                     |
| `--output -`      | Stream the Payload, then record the status                         | The complete Payload                         |

Recording `succeeded` before the file is in place would leave a false history after a write failure that the Run can detect. The framework never deletes a file the caller named.

## Failure report

- `error.outcome` is the business outcome this Run established. `details.recorded` is the last durable record of this Run: `none`, `intent` or `outcome`. A Run that established `applied` with only its intent recorded leaves the next agent able to establish only `unknown`.
- `details.result` holds the result the caller would otherwise lose. For an Envelope or `--value`, it holds the `data` of the success Envelope, whatever field `--value` selected, when the failure Envelope stays within the [Output budget](0009-an-oversized-result-fails-and-is-kept-never-truncated-or-reshaped.md). Over the budget, it is omitted without writing an Artifact, because the storage failure may affect the Workspace too. After `--output <path>` wrote the file, it holds that file's File reference. After a failure to record the outcome, it holds the result only when the result is plain JSON, so Content bytes are lost. `--output -` never carries it.
- When delivery fails and recording the final `failed` status also fails, `HISTORY_UNAVAILABLE` is the primary error and `details.delivery` carries the delivery failure's `code` and `message`. The history failure determines what the next agent can trust. A delivery failure of a write already recommends `none` under ADR 0009.
- The exit code is 5 for every `cause`, `busy` included. Agents branch on `error.code` and `details.cause`.

## Payload already on stdout

When the caller chose `--output -` and bytes reached stdout before a failure, the failure Envelope carries `meta.payload`: `complete` after the whole stream was written, `partial` after a failure midstream. The field is absent while stdout is empty. A caller may use stdout only when `meta.payload` is `complete`, whatever the exit code. stdout cannot be withdrawn once written. Spooling all Content before writing would need temporary space on the failure that may come from a full disk. A spooled `--all` Collection still keeps stdout empty for failures [before its last page](0009-an-oversized-result-fails-and-is-kept-never-truncated-or-reshaped.md#consequences).

## Recovery

Retry, Resume and Reconciliation require usable history, so Recovery never recommends them while the history failure persists. An `applied` outcome gets `none`. For `busy`, `retry` targets only the history operation or an inspection, never the write. Every other case gets `manual`.

## Considered Options

- Success with `HISTORY_UNAVAILABLE` in `meta.warnings` once the outcome is durable: the caller gets its result, but a warning is easy to miss, and the next agent finds a Run that may block the Operation.
- The first failure as the primary error, matching [competing Cancellation causes](0024-one-cooperative-deadline-per-run.md#competing-causes): consistent, but a delivery error hides that history is untrustworthy.
- An empty stdout guaranteed for every failure, by spooling `--output -` before writing: keeps ADR 0001 whole, at the cost of memory or a second storage path on the very failure that may come from a full disk.

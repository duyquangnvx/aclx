# Recover an Operation through `self operations`

An agent that lost the first Envelope may know neither the Operation ID nor the original Command path. Put lookup, inspection, Reconciliation and Resume together under the [reserved `self` group](0007-framework-flags-share-the-namespace-through-a-closed-reserved-list.md) so the agent can follow the same sequence in every CLI.

| Command                                   | Purpose                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `self operations list`                    | Find candidate Operations in [local history](0022-operation-history-is-local-to-a-user-and-cli.md).          |
| `self operations show <operationId>`      | Inspect the selected Operation's recorded evidence and [Liveness](0023-run-status-and-operation-outcome.md). |
| `self operations reconcile <operationId>` | Request a [read-only check](0025-evidence-for-reconciliation.md) of uncertain effects.                       |
| `self operations resume <operationId>`    | Continue [eligible unfinished work](0026-recovery-tracks-operation-steps.md) for the selected Operation.     |

Listing and inspection work offline and leave history unchanged. Even a single candidate requires [explicit selection](0020-operation-identity-across-runs.md). Reconciliation and Resume use the recorded Command path and follow the [continuation rules](0021-operation-history-follows-effect-and-intent.md#continuing-an-operation).

## Discover capabilities and inspect a candidate

Root help points to `self operations`. The original command's `--schema` describes its recovery capabilities under `data.execution.recovery`, including whether it supports Reconciliation. [Discovery](0004-discovery-runs-before-the-app-and-context-never-fails.md) reads no history. A command can support Reconciliation even when a particular Operation has nothing left to check.

Use `list` to narrow candidates by Command path and [safe context](0022-operation-history-is-local-to-a-user-and-cli.md#consequences). If the caller cannot distinguish two intents, stop and ask for evidence. A matching title alone cannot identify a create request.

For the selected Operation, `show` reports `data.actions` for Resume and Reconciliation alongside the recorded Runs, Step evidence and observed Liveness. It distinguishes an unsupported check, an unnecessary check, an owner blocking continuation and work eligible for further checks. The caller can inspect these facts while signed out. Before acting, the framework must still [check current authority and safety](0029-retry-safety-and-recovery.md#evaluate-each-proposed-change).

The available actions and the [recommended next action](0029-retry-safety-and-recovery.md#recommend-a-specific-action) answer different questions. For example, a completed search may leave a single plausible issue. Another check may be available, yet the agent should seek independent evidence before proceeding. Inspect `data.recovery` after a successful check and `error.recovery` after a failure. When an Envelope includes the selected Operation in `meta.operation`, its `actions` describe the updated evidence.

Each action carries its own `needs`. A null value means the caller cannot determine the inputs for that action. An empty list means the caller has nothing to supply for that group. A compatible [Reconciliation check](0037-inputs-for-reconciliation.md#inspect-each-action-independently) can still need the original account when Resume cannot interpret the goal.

## Find the inputs needed for Resume

When the installed command [can interpret the original goal for Resume](0035-recovery-across-cli-upgrades.md#inspect-without-continuing), `show` reports missing input field names in `data.actions.resume.needs`, grouped by the [checks and unfinished Steps that need them](0032-inputs-and-planning-on-resume.md#what-each-callback-can-use). Otherwise `data.actions.resume.needs` is `null`. Keep [protected values and comparison evidence](0030-retaining-recovery-evidence.md#separate-storage-from-inspection) out of the report. A flat list would hide which work can proceed when the caller lacks one field.

For example, an upload has a confirmed Video and two unfinished Steps. The caller needs the original privacy choice to evaluate Confirmation and the original account to establish scope. This excerpt shows `data.actions.resume`.

```json
{
  "available": true,
  "needs": {
    "confirmation": ["privacy"],
    "scope": ["account"],
    "steps": {
      "thumbnail": ["thumbnail"],
      "playlist": []
    }
  }
}
```

Supply the original fields in one [Input document](0006-each-field-has-one-argv-form-and-sources-never-override.md) with `self operations resume <operationId> --input <path>` or `--input -`. The groups explain where each field is used. A field used in several places still has one value in the document.

In this example, missing `privacy` blocks the whole Run even with `--yes`. With both shared fields verified and Confirmation satisfied, a missing `thumbnail` blocks only the thumbnail update. The empty array for `playlist` means the caller has no additional input to supply for that Step. Current authority, prerequisites and retry safety still need to be checked.

## Administer local history

| Command                                      | Result                                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `self operations delete <operationId> --yes` | Replace the Operation with a Tombstone.                                                       |
| `self operations clear <operationId> --yes`  | Remove the selected Tombstone and its protection against key reuse.                           |
| `self operations rotate-secret`              | Use a new secret for future fingerprints and retain generations still needed for comparisons. |

Both deletion commands require fresh Confirmation. Keeping them separate lets the caller discard recovery data while preserving protection against duplicates. Apply the [ownership, warning and deletion rules](0030-retaining-recovery-evidence.md#deletion-and-loss) even with `--yes`. Rotation cannot restore a lost secret.

## Why separate commands

Adding `--resume` and `--reconcile` to the original command would require the caller to supply a Command path already recorded in history. It would also give the same command two input contracts. For example, `yt video upload` needs the Video file to create a Video, while `yt self operations resume op8` can finish an independent Playlist insertion [without that file](0032-inputs-and-planning-on-resume.md). Separate commands keep those intents distinct and avoid reserving two more flags across every app.

See the [static Resume declaration and continuation results](0034-discovery-and-delivery-for-continuations.md) for how to interpret `--schema` before lookup and narrow the resulting Envelope.

An ordinary [keyed repeat](0029-retry-safety-and-recovery.md#keys-and-the-affected-system) still uses the original command and requires full Input compatibility.

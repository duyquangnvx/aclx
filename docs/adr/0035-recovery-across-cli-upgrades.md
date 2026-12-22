# Check the original goal before continuing an Operation

An upgrade can change what `video upload` does with a Playlist ID. Adding one Video and replacing the contents of the Playlist can accept identical input and keep identical recovery data. Keep [history](0022-operation-history-is-local-to-a-user-and-cli.md) readable across releases and check the meaning of the recorded Operation separately for each requested action.

## Identify the goal

Within a CLI identity, look up the exact recorded Command path. A rename removes the old path. A group or a shorter command consuming the remaining words as arguments cannot stand in for the original command. Never redirect recovery to another path. A scoped key on a different path can identify new work.

For every `write` and `destructive` command that starts Operations, the app declares an [Operation semantics version](../../GLOSSARY.md#execution). Record it with the [initial Operation](0020-operation-identity-across-runs.md#when-identity-begins) and keep it fixed. Change it when the business goal changes. A refactor, help edit or Timeout change alone preserves the version.

For example, this excerpt from a command's recovery declaration allows its check to interpret an earlier goal.

```json
{
  "recovery": {
    "operationVersion": "2",
    "reconcileVersions": ["1"]
  }
}
```

Compare these opaque strings by equality. The following table assumes the command has a Reconciliation check. Each permitted action still needs the usual evidence, [ownership](0027-operation-ownership-in-local-history.md), [scope and current authority](0022-operation-history-is-local-to-a-user-and-cli.md#acting-on-an-operation).

| Recorded version | Resume or keyed repeat | Reconciliation |
| ---------------- | ---------------------- | -------------- |
| `"2"`            | Eligible               | Eligible       |
| `"1"`            | Blocked                | Eligible       |
| `"0"`            | Blocked                | Blocked        |

Only an exact match with `operationVersion` permits Resume or a keyed repeat. Check the version on a [scoped key match](0028-input-compatibility-for-keyed-commands.md#compare-before-dispatch), including when another Run won the creation race. Keep the version out of the lookup key. Otherwise a changed goal could turn a repeat into a second creation.

The app can explicitly include other versions in `reconcileVersions` when its check understands their original goals. Use the recorded version to interpret the evidence and verify the original effects. This permission grants no write access and never upgrades the Operation. The [rules for useful checks](0025-evidence-for-reconciliation.md#when-a-check-is-available) still apply.

[SemVer 2.0.0 §§1, 4 and 8](https://semver.org/spec/v2.0.0.html#spec-item-1) govern the declared public interface and release numbering for projects using SemVer. A major release can change an unrelated command. [Google AIP-180](https://google.aip.dev/180#guidance) distinguishes wire and semantic compatibility in its guidance. The per-command version and separate permission to check earlier goals are aclx choices.

## Inspect without continuing

Offline [listing and inspection](0033-recovery-commands-under-self-operations.md) preserve the [safe facts](0030-retaining-recovery-evidence.md#separate-storage-from-inspection) recorded for the Operation, including the original path, IDs, timestamps, safe scope labels, Run statuses, Step evidence and outcomes. Report observed Liveness separately. No saved command module, schema, complete input or migration engine is needed.

Suppose the Video is confirmed and the Playlist insertion never started. If the path disappears, `show` still succeeds. This excerpt from `data` shows why the agent must stop.

```json
{
  "command": "video upload",
  "outcome": "partial",
  "execution": null,
  "actions": {
    "resume": { "available": false, "reason": "command_missing", "needs": null },
    "reconcile": { "available": false, "reason": "command_missing", "needs": null }
  }
}
```

When the path resolves, `execution` describes the installed command. Evaluate each action independently. Use `operation_incompatible` for an action whose declaration cannot interpret the recorded goal. Return `needs: null` on that action. An empty group would tell the caller that no input was missing. An available action remains subject to checks at execution.

For example, if the Playlist insertion was dispatched and its reply was lost, the two-Step Operation is now [`unknown`](0023-run-status-and-operation-outcome.md#combining-evidence-across-runs). With version `"1"` recorded and the declaration above, a useful check can be available even though Resume is blocked. See [the separate input requirements for each action](0037-inputs-for-reconciliation.md#inspect-each-action-independently). If the insertion never started, there is no uncertainty to check.

## Act on the selected Operation

For explicit Resume or Reconciliation, [acquire ownership](0027-operation-ownership-in-local-history.md#acquire-and-release-ownership) and [record the Run](0021-operation-history-follows-effect-and-intent.md#continuing-an-operation) before setup. Recheck the declaration before calling app business logic. An ordinary keyed command first needs its normal preflight to establish scope and locate the Operation. Once identified, the same refusal rules apply under ownership before any further change.

Use the action's reason as [`meta.refusal`](0008-expected-failures-are-returned-from-a-closed-catalog.md#recovery-refusals) for `command_missing` or `operation_incompatible`. Finish the failed Run with `error.outcome: "not_started"` and preserve `meta.operation.outcome`. A failure loading an existing module is a CLI fault (`INTERNAL`). A missing Operation or unusable history follows the separate history rules.

For unfinished work recommend [Reconciliation](0029-retry-safety-and-recovery.md#recommend-a-specific-action) of the same Operation when a compatible check can help. Otherwise recommend `manual` to seek a compatible CLI or independent evidence. For `applied`, recommend `none`. Never suggest a downgrade, a replacement command, a new key or a new Operation to bypass a refusal.

## What changes across releases

With the same upload goal, use the [current Timeout, Confirmation and field declarations](0034-discovery-and-delivery-for-continuations.md#after-selection). Unreadable [thumbnail recovery data](0030-retaining-recovery-evidence.md#resume-only-verifiable-work) blocks only work that needs it. An independent Playlist insertion can proceed with the verified Video and Playlist IDs after the remaining checks. Never upload the confirmed Video again.

If an app declares `ztask issue create` as keyed, a matching key and Input fingerprint cannot authorize a changed goal. A compatible read-only check can investigate a lost reply. One matching title still cannot establish which request created the issue.

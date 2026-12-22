# Reconciliation can succeed without resolving an Operation

Every `write` or `destructive` command must supply a [Reconciliation](../../GLOSSARY.md#failure) check or explicitly declare that it cannot verify the effect. Only the app knows what the affected system can prove, so it returns a structured assessment. The framework owns [Operation history](0021-operation-history-follows-effect-and-intent.md), combines evidence across Runs and determines which next actions are safe.

## When a check is available

Discovery reports whether the command supports Reconciliation and [which inputs its check accepts](0037-inputs-for-reconciliation.md#discover-the-two-schemas). For an unsupported command, aclx omits that recommendation and refuses an explicit check before calling app business logic. An independent guarantee of safe repetition can still apply.

Only an unresolved effect warrants a check. Allow it for an `unknown` Operation and for a `partial` one with at least one uncertain effect. A `partial` Operation with only confirmed completions and confirmed omissions needs no check. Refuse Reconciliation for `not_started`, `not_applied` and `applied`. Ordinary reads can still show the current state of a resource.

The [Liveness rules](0023-run-status-and-operation-outcome.md#inspecting-an-unfinished-run) and [scope and authority checks](0022-operation-history-is-local-to-a-user-and-cli.md#acting-on-an-operation) apply to every Reconciliation.

## Evidence depends on the goal

For a request to create a new issue, the app must connect the creation to this particular Operation. Even one exact title match could belong to another caller. For a request to ensure that a specific issue is closed, observing that issue in the closed state suffices if that is the entire goal.

A resource ID saved from a successful create or a transaction record linking an Idempotency key to a successful creation can establish that connection. Sending the key alone proves nothing about the result. A caller can supply a candidate ID for the app to verify. Selecting a candidate or giving [Confirmation](0002-execution-declares-business-effect-statically-and-confirm-not-risk.md) provides no proof of creation.

To establish `not_applied`, the app must rule out both an effect that already occurred and one that could still occur from an earlier attempt. A final rollback covering all attempts can establish both. An empty search alone cannot. [Amazon EC2 documents delayed visibility after creation](https://docs.aws.amazon.com/ec2/latest/devguide/eventual-consistency.html), and [HTTP 202](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.3) leaves processing unfinished.

This evidence rule applies across protocols in aclx. For HTTP, [RFC 9110 §9.2.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) advises clients against automatically retrying a non-idempotent method unless they know the request semantics are idempotent or can determine that the original request was never applied.

## What a successful check means

A completed search with several plausible matches can be a successful Run. A failed search due to lost connectivity is a failed Run. Either leaves the previous [Operation outcome](0023-run-status-and-operation-outcome.md#combining-evidence-across-runs) intact when it supplies no new business evidence.

The app returns a [Reconciliation finding](../../GLOSSARY.md#failure) for each effect it checks. Only conclusive evidence warrants `applied` or `not_applied`. Even a high confidence score can associate an issue with the wrong Operation. For `inconclusive`, the app reports a reason from the framework's vocabulary.

| Reason                  | What the app established                                                | Guidance                                                           |
| ----------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `pending`               | The affected system confirms that processing continues.                 | Wait before checking again.                                        |
| `not_visible`           | The result may still be propagating.                                    | Wait before checking again.                                        |
| `ambiguous`             | Several candidates remain plausible.                                    | Gather evidence distinguishing the candidates.                     |
| `insufficient_evidence` | The available evidence falls short, even if only one candidate remains. | Seek additional evidence.                                          |
| `conflicting_evidence`  | The available evidence supports incompatible conclusions.               | Investigate before any write that depends on the disputed finding. |

Each explicit request runs one logical check, which can require several queries. The app can pass along the system's suggested wait before another check. aclx returns control to the caller without polling, starting another Run or dispatching a write.

## Guidance after a check

Provide [Recovery](../../GLOSSARY.md#failure) after both successful and failed checks. If a transient failure warrants retrying the check, identify Reconciliation of the same Operation as the target in structured data. A failed read gives no permission to repeat the original write.

Use the accumulated Operation outcome to guide the next step. For `applied`, no further write is needed. For `not_applied`, evaluate retry safety. For `partial`, consider recovery of missing effects. For `unknown`, use the findings to identify useful checks or additional evidence and stop when necessary.

## When to stop

Keep both sides of a contradiction. For an unfinished Operation, treat the disputed effect as uncertain, recompute the outcome from the remaining evidence and block writes that depend on the disputed conclusion. A newer observation alone cannot settle the dispute. Further checks can establish what happened. A later deletion of an issue is compatible with its earlier creation, and an [`applied` Operation remains final](0023-run-status-and-operation-outcome.md#combining-evidence-across-runs).

Recommend `manual` when further checks cannot help and there is no independent basis for a safe retry. A person can supply new evidence or restore access for verification. Nobody can override the recorded outcome by assertion. An Operation can remain `unknown` indefinitely.

## Interruption during a check

Validate the complete set of findings and persist it atomically before delivering the result. Reject the entire set as [`INTERNAL`](0008-expected-failures-are-returned-from-a-closed-catalog.md) if a finding lacks a required reason, refers to an effect outside the Operation or gives incompatible verdicts for the same effect. Conflicting observations can support one valid `inconclusive` finding with reason `conflicting_evidence`. Invalid findings leave previous evidence intact and cannot justify a write.

A crash before that commit leaves the previous evidence intact. Repeating reads costs time, but a partial search could omit a second matching candidate. After the commit, all findings survive even if the Run ends as [`interrupted`](0023-run-status-and-operation-outcome.md#what-survives-interruption).

If the check returns valid findings after [Timeout or Cancellation](0024-one-cooperative-deadline-per-run.md#competing-causes), record them while preserving the Run failure. A late confirmation can establish `applied` even when the caller receives a timeout error.

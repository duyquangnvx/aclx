# Run status and Operation outcome answer different questions

Track the [status of each Run and the outcome of its Operation](../../GLOSSARY.md#execution) independently. A command can achieve its business goal and then fail while delivering an Artifact. Conversely, losing a reply can leave the effect uncertain even after the process has stopped, as illustrated by [gRPC deadline errors](https://grpc.io/docs/guides/status-codes/).

The Operation outcome uses the same vocabulary as the [outcome of a failed Run](0008-expected-failures-are-returned-from-a-closed-catalog.md). New evidence about the business effect can change the Operation outcome. For example, if the first Run established `partial` and the next [continuation fails during setup](0021-operation-history-follows-effect-and-intent.md#continuing-an-operation), the new Run reports `not_started` and the Operation remains `partial`.

## Reporting progress in a Resume Envelope

In a failed Resume, `error.outcome` describes the business effects of the work attempted in this Run. `meta.operation.outcome` describes the whole goal using evidence across Runs. Use the latter to decide whether the Operation is complete. A Run can apply every change it attempts and still fail because another required Step remains blocked.

For example, all three [Resume reports](0026-recovery-tracks-operation-steps.md#report-the-result-of-resuming-an-operation) below carry `RESUME_BLOCKED`. The Video was already confirmed in each case.

| What happened in this Run                                                         | `error.outcome` | `meta.operation.outcome` |
| --------------------------------------------------------------------------------- | --------------- | ------------------------ |
| Playlist insertion succeeded. The original thumbnail file was missing.            | `applied`       | `partial`                |
| The file was still missing on the next Resume. No Step was dispatched.            | `not_started`   | `partial`                |
| The thumbnail update succeeded. An earlier Playlist insertion remained uncertain. | `applied`       | `unknown`                |

## Combining evidence across Runs

Keep the evidence for each required effect. A later attempt can make a previously missing effect uncertain while leaving other confirmed effects intact. A failed Reconciliation that adds no business evidence preserves the previous outcome.

| Previous outcome | What the evidence now establishes                                                     | Operation outcome |
| ---------------- | ------------------------------------------------------------------------------------- | ----------------- |
| Any              | The goal was confirmed complete, including when the desired state already held        | `applied`         |
| `applied`        | Any later observation, including a resource change by another Operation               | `applied`         |
| Before `applied` | Execution has provably never started                                                  | `not_started`     |
| Before `applied` | Execution was attempted and none of the required effects took place                   | `not_applied`     |
| Before `applied` | At least one required effect is confirmed complete and another is confirmed missing   | `partial`         |
| Before `applied` | A possible effect leaves the evidence insufficient to decide among the above outcomes | `unknown`         |
| Any              | A setup failure or unsuccessful check adds no evidence about the effects              | Unchanged         |

For example, if A and B are complete and the last required step C times out after dispatch, the outcome moves from `partial` to `unknown` because C might have completed. If B is still known to be missing, the outcome stays `partial` even with C uncertain. Both cases preserve the evidence for A. An `applied` outcome is final for that intent. Restoring the desired state after an independent change requires a new Operation.

## Inspecting an unfinished Run

Check [Liveness](../../GLOSSARY.md#execution) only when a Run lacks a recorded final result. A stored `running` entry can outlive its process. A missed heartbeat alone cannot establish death because [Node.js timers can be delayed](https://nodejs.org/download/release/v24.16.0/docs/api/timers.html#settimeoutcallback-delay-args). A matching PID alone cannot establish that the original process is alive because [PIDs can be reused](https://nodejs.org/download/release/v24.16.0/docs/api/child_process.html#subprocesskillsignal).

| Liveness  | What inspection can report                                             | Retry, recovery or Reconciliation        |
| --------- | ---------------------------------------------------------------------- | ---------------------------------------- |
| `alive`   | The Run is still running.                                              | Blocked                                  |
| `dead`    | The Run was interrupted.                                               | Evaluate the remaining safety conditions |
| `unknown` | The last recorded status is `running`. Current activity is unverified. | Blocked                                  |

Inspection and ordinary reads remain available in every case. Inspection can report `interrupted` without changing history. Persisting that observation waits for explicit recovery. There is no force override for a live or unverified owner. Reconciliation also waits because an active writer could invalidate the observation before it enters history. Even confirmed process death says nothing about whether a remote write took effect.

## What survives interruption

The sequence below covers a command with one implicit Step. For a command with explicit Steps, apply the [dispatch and evidence rules to each Step](0026-recovery-tracks-operation-steps.md#what-survives-an-interruption) and combine the evidence across the Operation.

1. **Before dispatch.** [Persist the intent](0020-operation-identity-across-runs.md#when-identity-begins) before the handler can act. If that write fails, stop before dispatch. If a first Run dies with only this record, report `interrupted` and `unknown`. A crash just before the call and a crash just after a remote commit can leave identical evidence.
2. **When the handler returns.** Persist the business outcome before validating or delivering output. This extra write preserves evidence such as `applied` even if the Run dies while writing an Artifact.
3. **When the Run result is known.** For an Envelope, persist the final Run status after preparing the result and before emitting it. The caller may lose the Envelope even when the status is `succeeded`. For streamed `--output -`, wait for the stream to finish or fail before recording the final status because delivery can still fail midstream. [ADR 0031](0031-history-failure-after-delivery-begins.md#order-of-recording-and-delivery) sets the order for `--value` and `--output <path>`.

| Last durable evidence when the process has ended | Run status    | What the next agent knows                                |
| ------------------------------------------------ | ------------- | -------------------------------------------------------- |
| Only the first Run's intent                      | `interrupted` | The effect is `unknown`.                                 |
| Business outcome recorded, no final Run result   | `interrupted` | The recorded business evidence survives.                 |
| Final success recorded                           | `succeeded`   | The Run succeeded. Receipt by the caller is unconfirmed. |
| Final failure recorded                           | `failed`      | The failure can coexist with an `applied` outcome.       |

## When history cannot record a known effect

If a write took effect and persisting its outcome fails, report a distinct framework failure with the known outcome and [the result the caller would otherwise lose](0031-history-failure-after-delivery-begins.md#failure-report). Repeating the write could duplicate it. If the caller also loses that failure Envelope, a later observer can rely only on surviving evidence. The current Run may have reported `applied` while the next agent can establish only `unknown`. Recommend Reconciliation for the unresolved history only [when the check is available](0025-evidence-for-reconciliation.md#when-a-check-is-available).

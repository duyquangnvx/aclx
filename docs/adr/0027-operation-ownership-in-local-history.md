# One Run owns an Operation across history commits

Keep [Operation history](0022-operation-history-is-local-to-a-user-and-cli.md) in SQLite, using the built-in `node:sqlite` module inside `@aclx/core`. Replacing a JSON file can publish a complete snapshot while still losing a concurrent update. [SQLite serializes writers](https://www.sqlite.org/isolation.html) and lets the framework commit related changes atomically without another package.

Load SQLite only when history is needed. This keeps [Discovery](0004-discovery-runs-before-the-app-and-context-never-fails.md) and ordinary reads independent of storage initialization. The module is a release candidate at both supported runtime floors, [Node 24.16.0](https://nodejs.org/download/release/v24.16.0/docs/api/sqlite.html) and [Node 26.1.0](https://nodejs.org/download/release/v26.1.0/docs/api/sqlite.html).

## Exclusion follows the Operation

At most one Run can hold [Operation ownership](../../GLOSSARY.md#execution) at a time, including during Reconciliation. Different Operations can progress concurrently. The owner must remain identifiable across [separate durable commits](0023-run-status-and-operation-outcome.md#what-survives-interruption) while a handler works. Keeping a write transaction open for the whole Run would prevent unrelated Operations from recording progress.

In one transaction, look up a [scoped Idempotency key](0022-operation-history-is-local-to-a-user-and-cli.md#acting-on-an-operation) and create an Operation only if neither an Operation nor a [Tombstone](0030-retaining-recovery-evidence.md#deletion-and-loss) matches. Two simultaneous first uses of the same key identify one Operation. Incompatible input yields `CONFLICT`. Compatible input still requires exclusive ownership and a separate decision about retry safety.

When another Run owns the Operation, fail promptly. Report the Operation ID, owning Run ID, available [Liveness](0023-run-status-and-operation-outcome.md#inspecting-an-unfinished-run) information and a safe next step such as inspection. Never queue the request to execute after the owner finishes.

Local ownership coordinates callers using the same history. Independent Operations can affect the same remote resource. The app must still respect the affected system's concurrency and Idempotency guarantees.

## Acquire and release ownership

A single process can host several Runs. Record the owning Run ID against the Operation, together with the acquisition time and the process identity needed to assess Liveness. Acquire ownership in a short transaction and commit before starting exclusive work. Execute app logic outside that transaction.

Every update to the Operation's business evidence must check the owning Run ID in the same transaction as the update. If the Run no longer owns the Operation, stop dispatching work and leave the new owner's evidence untouched. This check protects local history. It cannot recall a request already sent to another system.

Keep ownership until the active handler settles, including after [Timeout or Cancellation](0024-one-cooperative-deadline-per-run.md#what-expiry-means). Record the final Run status and release ownership in one transaction. A crash before that commit leaves the owner recorded for the next observer to assess.

## Identify the original process

The internal [Host](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md) records the PID and, where reliable, the process start time, boot identity and information about which processes the observer can see. It reports [Liveness](0023-run-status-and-operation-outcome.md#inspecting-an-unfinished-run) and the reason for its assessment. This keeps platform details out of app code and lets a test Host reproduce PID reuse or denied access.

| Observation                                                                    | Liveness  |
| ------------------------------------------------------------------------------ | --------- |
| The original process is identified and still running                           | `alive`   |
| Confirmed termination or a verified reboot of the same machine                 | `dead`    |
| The PID is absent where the original process would be visible                  | `dead`    |
| A reliable, comparable process start time shows the PID was reused             | `dead`    |
| Only the PID matches, access is denied, or the observations cannot be compared | `unknown` |

[Node's signal zero](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#processkillpid-signal) tests process existence. [Linux PID namespaces](https://man7.org/linux/man-pages/man7/pid_namespaces.7.html) can give observers different views. The [available evidence varies by platform](https://github.com/duyquangnvx/aclx/blob/98ac937504b5b8277a8e618fbeeda66341047081/docs/research/owner-liveness.md). Use Node and available OS facilities without adding a native dependency or parsing human-readable process listings. This can delay recovery when a PID has been reused.

Keep a single history database. A separate SQLite lock per Run would add file management without establishing process identity. A live owner can release a lock by [rolling back a transaction](https://www.sqlite.org/lang_transaction.html), and a busy lock alone cannot identify its holder.

## Take over after confirmed death

Ownership has no lease or periodic heartbeat. A suspended laptop or a blocked event loop can leave a live process silent for hours. Waiting can delay recovery indefinitely, but elapsed time cannot establish that the owner has stopped.

After confirming the previous owner's death, an explicit continuation must still win a compare-and-swap. In one transaction, verify that the recorded owner is the exact Run observed, mark that Run `interrupted`, and record the new Run and its ownership. If the owner has changed, reject the competing claim. An observation about the previous owner gives no authority over its successor.

For example, if B and C both establish that A died and B takes over first, C cannot use its observation of A to displace B. Even the winner still needs the [business evidence](0025-evidence-for-reconciliation.md) and [Step safety checks](0026-recovery-tracks-operation-steps.md#evaluate-idempotency-at-the-level-of-the-proposed-change) required for the next action.

## Inspection during execution

Read each history snapshot from committed data. A reader sees a saved [Step result and its recovery data](0026-recovery-tracks-operation-steps.md#what-survives-an-interruption) together, even during an active Run. Inspection leaves history and ownership unchanged.

## Durability on local storage

Use SQLite [write-ahead logging (WAL)](https://www.sqlite.org/wal.html) on a local filesystem so readers can usually inspect history while a writer commits. WAL requires all participating processes to share the same host. Keep read and write transactions short, close connections after use and leave automatic checkpointing to SQLite. Some committed changes may still reside in the WAL. Leave the WAL and shared-memory files under SQLite's control, including after a crash.

Set [`synchronous=FULL`](https://www.sqlite.org/pragma.html#pragma_synchronous) so SQLite syncs the WAL at each commit. Request [`fullfsync=ON`](https://www.sqlite.org/pragma.html#pragma_fullfsync) for stronger flushing on macOS. The extra I/O is worthwhile because losing the last dispatch record could lead an agent to repeat a completed change. Durability across power loss depends on the filesystem and device honoring synchronization requests.

Verify the effective journal mode and required settings when opening history. If a connection cannot meet the requirements, report a framework failure before starting new business changes. Silently falling back to weaker settings would give different Runs different guarantees.

## Bound waits for storage

An unrelated short transaction can cause [`SQLITE_BUSY`](https://www.sqlite.org/rescode.html#busy) without anyone owning the requested Operation. Allow up to one second of contention waiting per history operation, shared across attempts. This is an aclx policy choice. During execution the remaining [Run budget](0024-one-cooperative-deadline-per-run.md#what-counts) can shorten that wait. Recording evidence and finalizing the Run retain their own bounded waits after Deadline expiry.

Use short asynchronous waits between safe storage attempts. A long [SQLite busy timeout](https://www.sqlite.org/c3ref/busy_timeout.html) on a synchronous connection would delay Cancellation. Waiting for storage never repeats business work or queues a request behind an identified owner.

## Missing or damaged history

Only starting new work can initialize a history database, and only in the absence of evidence that an earlier database was damaged or partly lost. Inspection and continuation must never create a replacement. An orphaned WAL, for example, may still hold earlier commits. If all local traces disappear, a fresh installation and complete history loss can look identical. A missing record cannot establish that a remote change never happened.

If corruption is detected, preserve the database and its related files for manual investigation. Never automatically delete, reset or rebuild them. [SQLite's recovery documentation](https://www.sqlite.org/recovery.html) explains how salvaged data can omit committed changes or resurrect deleted records.

## When history is unavailable

Report [`HISTORY_UNAVAILABLE`](0008-expected-failures-are-returned-from-a-closed-catalog.md#consequences) when a required history operation fails. Discovery and ordinary reads remain available. Inspection requires a trustworthy snapshot. Writes, destructive commands, retries, recovery and Reconciliation require usable persistent history. An in-memory fallback would hide prior work from the next agent.

Before an intent is durable, stop before dispatch. If a [full disk](https://www.sqlite.org/rescode.html#full) or another storage failure prevents recording a result, preserve the [known business outcome](0023-run-status-and-operation-outcome.md#when-history-cannot-record-a-known-effect) in the failure report and stop starting new Steps. A later observer can rely only on committed evidence. Never reclaim space automatically by deleting history or Artifacts.

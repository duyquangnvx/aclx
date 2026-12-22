# Each Run has at most one cooperative Deadline

A command can set a [Timeout](../../GLOSSARY.md#execution) and the caller can supply `--timeout`. The shorter duration wins so the caller can limit the wait while respecting the command's ceiling. If neither sets a Timeout, aclx imposes no time limit. A single default would have to serve both quick lookups and long transfers.

## Specify a Timeout

Accept `--timeout` once, with a positive decimal integer immediately followed by `ms`, `s`, `m` or `h`. Examples include `500ms`, `30s`, `30m` and `2h`. Requiring a unit prevents a caller and a CLI from interpreting the same number as seconds and milliseconds.

Validate the requested duration before applying any command ceiling. Its value in milliseconds must be a positive safe integer. Reject a missing value, a repeated flag, a sign, a bare number, zero, a fraction, a compound duration or overflow with [`INVALID_INPUT` and exit 2](0008-expected-failures-are-returned-from-a-closed-catalog.md). For example, write `90s` for a minute and a half.

The command's `--schema` reports its declared ceiling in milliseconds at `data.execution.timeoutMs`, or `null` when it declares none. [Resume](0034-discovery-and-delivery-for-continuations.md#before-selecting-an-operation) identifies the original command as the source of its ceiling. [Discovery](0004-discovery-runs-before-the-app-and-context-never-fails.md) ignores any caller-supplied Timeout.

The accepted range is an aclx choice. [Node.js sets an oversized timer delay to 1 ms](https://nodejs.org/download/release/v24.16.0/docs/api/timers.html#settimeoutcallback-delay-args) above 2,147,483,647 ms. For longer waits, schedule bounded intervals against the same monotonic Deadline so a valid long Timeout cannot expire immediately.

## What counts

The budget starts when the Run begins, including command loading and input resolution even when the limit becomes known later. Dependencies setup, scope resolution, planning, handler execution, output validation and delivery all consume the same budget. [Discovery](0004-discovery-runs-before-the-app-and-context-never-fails.md) stays outside it. Final history recording and cleanup have a separate opportunity to finish so expiry cannot by itself erase evidence of a [business outcome](0023-run-status-and-operation-outcome.md).

Each page and retry within the Run inherits the remaining time, following the same principle as [gRPC deadline propagation](https://grpc.io/docs/guides/deadlines/#deadline-propagation). An explicit recovery starts another Run with its own budget. A fresh Deadline says nothing about the validity of an Idempotency key.

## What expiry means

aclx requests Cancellation through [`AbortSignal`](https://nodejs.org/download/release/v24.16.0/docs/api/globals.html#class-abortsignal). Handlers cooperate by observing the signal and passing it to dependencies that support cancellation. A blocked event loop can delay [timer callbacks](https://nodejs.org/download/release/v24.16.0/docs/api/timers.html#settimeoutcallback-delay-args), and work can continue after a signal is sent. Guaranteeing forced termination would require isolation beyond the in-process execution model.

Check elapsed time against a [monotonic clock](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#processhrtimebigint) at stage transitions. A handler can return after the Deadline before the timer callback runs. Once the budget is spent, stop starting new work, including further pages and retries.

Wait for an active handler to settle before disposing Dependencies, releasing ownership of the Operation or finalizing the Run. A handler that ignores Cancellation can keep the caller waiting indefinitely. If the process is killed, apply the [interruption rules](0023-run-status-and-operation-outcome.md#what-survives-interruption).

## Outcome at expiry

When the Run exceeds its Deadline, it fails with the [timeout error](0008-expected-failures-are-returned-from-a-closed-catalog.md#consequences) even if the handler later succeeds. Preserve the strongest available evidence about the business effect.

| Evidence for this Run                                                                                            | Run outcome   |
| ---------------------------------------------------------------------------------------------------------------- | ------------- |
| The Deadline expires during input handling or Dependencies setup, before execution                               | `not_started` |
| A plan or read is in progress, or a write is confirmed to have had no effect                                     | `not_applied` |
| A write may have taken effect and the evidence is inconclusive                                                   | `unknown`     |
| Some required effects are confirmed complete and others confirmed missing                                        | `partial`     |
| The goal was met, including late success or expiry during output validation or delivery after a successful write | `applied`     |

For a confirmed late success, record the business outcome and report recovery strategy `none`. Repeating the write could duplicate an already completed effect. A recovery Run has its own outcome. The [Operation outcome](0023-run-status-and-operation-outcome.md#combining-evidence-across-runs) still accounts for earlier Runs.

## Explicit Cancellation

Each Run supplies one `signal` of type `AbortSignal` to the Dependencies factory, scope resolver, plan and handlers for execution, recovery and Reconciliation. The signal is present even without a Deadline. This lets the app pass it through to cooperating libraries without installing process listeners or checking which source requested cancellation.

An in-process caller can request Cancellation with its own `AbortSignal`. The real CLI also accepts [signals delivered by Node.js](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#signal-events), including Ctrl+C (`SIGINT`), Unix `SIGTERM` and Windows Ctrl+Break (`SIGBREAK`). Explicit Cancellation uses the same evidence rules as [Deadline expiry](#outcome-at-expiry), reports the [cancellation failure](0008-expected-failures-are-returned-from-a-closed-catalog.md#consequences) and never triggers an automatic retry.

When the real CLI receives a second Ctrl+C during shutdown, it forces termination so a caller can escape a handler that ignores the first request. This escape applies only to the real CLI process. Forced termination, including `SIGKILL`, can bypass cleanup, final history recording and output. The next agent must use the [surviving evidence](0023-run-status-and-operation-outcome.md#what-survives-interruption).

## Competing causes

The first cause of Cancellation determines the primary [Error code](0008-expected-failures-are-returned-from-a-closed-catalog.md#consequences). Check the monotonic clock when a request arrives so a delayed timer cannot reverse the order. Once the cause is established, a later handler result can supply business evidence without replacing that cause.

| Events in order                                                                      | Result                                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------- |
| Deadline passes, Ctrl+C arrives, timer callback fires                                | Run Timeout                                       |
| Ctrl+C arrives before the Deadline, then the Deadline passes while the handler stops | Explicit Cancellation                             |
| Deadline passes, handler returns `CONFLICT` with `not_applied`                       | Run Timeout with `not_applied`                    |
| Handler succeeds in time, Deadline passes during output validation                   | Run Timeout with the established business outcome |
| Run result is decided, a cancellation request arrives during cleanup                 | Keep the decided result                           |

## Finalization

Once the Run result is decided, finish recording history and cleaning up even if the Deadline expires or a first cancellation request arrives. Cleanup has no separate Timeout. Stopping the wait would leave the framework unable to tell whether disposal had finished. A stalled disposer can therefore delay the caller indefinitely. The real CLI's second Ctrl+C escape still applies.

Failures during [Dependencies disposal](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md) or [temporary file cleanup](0003-one-project-workspace-owned-by-core.md) add warnings and preserve the Run result and business outcome. A [history write failure](0023-run-status-and-operation-outcome.md#when-history-cannot-record-a-known-effect) affects the evidence available to the next agent and requires separate error handling.

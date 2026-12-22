# Continue an Operation in one Run through the existing entries

`yt self operations resume op8` may need the app's authenticated client to finish a Playlist insertion. Inspecting the same upload must work while signed out. Choose the work from the invocation and the selected Operation. Calling `run` again for the original command would start a second Run, reset the Deadline and risk creating another Video.

## What callers learn

Keep the [existing package entries](0012-one-package-one-entry-and-a-dependency-test-for-splitting.md). The root of `@aclx/core` exposes the authoring functions and caller-facing types. Use `defineCli` for [CLI identity](0022-operation-history-is-local-to-a-user-and-cli.md) and the Dependencies factory. Use `defineCommand` to declare execution, scope, [versions](0035-recovery-across-cli-upgrades.md#identify-the-goal), evidence, Steps and Reconciliation. The handler receives the Run's `signal` and, for explicit Steps, [`required`, `targets` and `step`](0026-recovery-tracks-operation-steps.md#one-declaration-for-several-targets) as applicable. An in-process caller can pass its own signal with `run(cli, { signal })`.

Tests use [`@aclx/core/testing`](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md#test-recovery-as-a-fresh-caller). Typed `testCli` calls recognize `self operations` without app registration and render argv and stdin for the same pipeline as shell calls. [`checkCli`](0017-app-rules-are-enforced-by-types-and-the-test-harness-not-by-lint.md#check-recovery-declarations-offline) checks the declarations offline.

Recovery adds code to the installed package. Keep [`yaml` as the only runtime dependency](0015-core-takes-one-runtime-dependency-and-writes-the-rest.md) and `zod` as a peer. [Both supported Node floors include SQLite](0027-operation-ownership-in-local-history.md), so there is no additional dependency to justify splitting the package or raising the floor. Node supports [explicit package exports](https://nodejs.org/download/release/v24.16.0/docs/api/packages.html#main-entry-point-export) and [dynamic imports](https://nodejs.org/download/release/v24.16.0/docs/api/esm.html#import-expressions). aclx keeps storage internal, exposes no plugin or recovery subpath and loads `node:sqlite` only for history.

## Route by the requested work

[Discovery](0004-discovery-runs-before-the-app-and-context-never-fails.md) precedes execution. It can load declarations for help and schemas without initializing history or building Dependencies. The same applies to `self operations resume --schema` with or without an Operation ID.

| Invocation                                                                      | Operation history                                         | App Dependencies                                                |
| ------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------- |
| Ordinary app read or dry run                                                    | None                                                      | Once if declared and setup is reached                           |
| App write or destructive command                                                | Start an Operation or handle a scoped key match           | Once if declared and setup is reached                           |
| `self skills`                                                                   | Track installation and removal, skip status and dry runs  | None                                                            |
| `self operations list` or `show`                                                | Inspect a committed snapshot offline                      | None                                                            |
| Explicit Resume or Reconciliation                                               | Acquire ownership and add a Run to the selected Operation | Once if the original app command uses them and setup is reached |
| [History administration](0030-retaining-recovery-evidence.md#deletion-and-loss) | Maintain history without creating an Operation            | None                                                            |

An ordinary read still goes through Binding, input validation, Resource resolution, its handler and delivery. It can write an Artifact without loading SQLite. By contrast, read-only Reconciliation records evidence. [Unusable history](0027-operation-ownership-in-local-history.md#when-history-is-unavailable) prevents trustworthy inspection and tracked execution. Report `HISTORY_UNAVAILABLE` without falling back to an untracked write. Discovery and ordinary reads remain available.

## Who controls a change

The Run pipeline owns one Run ID, one cancellation signal, at most one Deadline and one finalization. For an explicit continuation, resolve the [recorded command](0035-recovery-across-cli-upgrades.md#act-on-the-selected-operation) in that Run. Apply [Confirmation and setup](0032-inputs-and-planning-on-resume.md#resume-by-operation-id) once where required. The [Deadline module](0024-one-cooperative-deadline-per-run.md#what-counts) counts lookup time, combines cancellation sources and preserves the first cause.

The app chooses Step order and supplies the domain checks and changes. The Recovery module controls dispatch for both implicit and explicit Steps. Returning a permission flag to the pipeline would leave every caller responsible for keeping the check, the write and the evidence together.

1. Evaluate the recorded evidence and [retry safety](0029-retry-safety-and-recovery.md#evaluate-each-proposed-change). Skip completed Steps. For eligible work, verify prerequisites and prepare the request.
2. Record dispatch intent under ownership before allowing the change. Run the app callback outside the transaction. An implicit Step uses the ordinary handler and [reuses the Operation's intent and outcome writes](0026-recovery-tracks-operation-steps.md#what-survives-an-interruption).
3. Commit the result and validated evidence before returning the Step result for further work. A failure to record evidence stops further dispatch. During Reconciliation, [commit the validated findings together](0025-evidence-for-reconciliation.md#interruption-during-a-check). Derive the Operation outcome and safe guidance from the accumulated evidence.

The Operation history module provides snapshot inspection, atomic creation or acquisition, ownership-checked intent and evidence recording, and final status with release in one transaction. It owns [SQLite settings, takeover and contention handling](0027-operation-ownership-in-local-history.md). A storage retry never calls an app handler.

## Finish once

The pipeline waits for active callbacks to settle, including after Cancellation. It coordinates [Dependencies disposal and cleanup](0024-one-cooperative-deadline-per-run.md#finalization), Delivery and the final status. Delivery prepares the Envelope or Payload and reports file or stream progress. The pipeline applies the [recording order and failure precedence for each delivery mode](0031-history-failure-after-delivery-begins.md). A late reply can prove an issue was created even when the Run times out. A failed delivery cannot undo that evidence.

## Run the same rules in tests

The internal Host is the seam for time, process signals and identity, filesystem access and I/O. Real and test adapters share the pipeline, Recovery, Delivery and actual SQLite history. A fake clock controls Deadlines independently for each client. Two clients sharing an external test-owned home and CLI identity must receive distinct Run IDs even at the same fixed time. Disposing one leaves the shared history intact.

Use simulated Dependencies to count remote changes and inspect the resulting Envelopes and stdout bytes. The public client cannot patch history, override ownership or skip checks. Use [separate processes](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md#what-needs-a-real-process) to verify interruption and takeover.

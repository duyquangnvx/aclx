# Recovery tracks the caller's goal in Operation steps

A `write` or `destructive` command has one implicit [Operation step](../../GLOSSARY.md#execution) by default. The app identifies separate Steps when parts of the goal can complete independently and need individual recovery. [Effect](0002-execution-declares-business-effect-statically-and-confirm-not-risk.md) still classifies the command as a whole.

## What counts as a Step

Only the framework derives `partial` from [evidence across Steps](0023-run-status-and-operation-outcome.md#combining-evidence-across-runs). A handler cannot return `partial` for one Step. Commands whose effects can complete separately must declare explicit Steps so the framework can identify which effects remain safe to attempt.

An upload can send hundreds of chunks to create one video. Creating the video is a Step. A thumbnail and a playlist entry are each additional required Steps when the caller requests them. If the caller omits both options, creating the video alone meets the goal.

The same distinction applies to [skill installation](0011-a-skill-is-rendered-once-for-every-harness-and-installed-as-an-owned-copy.md). Each requested copy of a skill in a target directory can complete separately. Reading the source and preparing a temporary directory are implementation details of installing that copy.

## Identify the required Steps before the first change

The app determines the full set of required Steps from validated input and information available before the first change. aclx records that set with the [Operation](0020-operation-identity-across-runs.md#when-identity-begins) and keeps it fixed across Runs. A missing thumbnail request and an interrupted thumbnail upload then have distinct histories. This limits commands to Steps they can identify up front, even when the results they need become available later.

For explicit Steps, the app supplies a stable `stepId` unique within the Operation. aclx identifies a Step by `operationId` and `stepId` together. For example, `review:agents` and `review:claude` distinguish copies of the same skill even if the app changes the order of installation. An execution index or function name could associate a previous result with the wrong target.

## One declaration for several targets

A fixed Step name identifies one possible Step. A declaration with a target schema can describe several. For example, [skill installation](https://github.com/duyquangnvx/aclx/blob/5600d78ad3a0a4b724ef8b5384af3d81a1f0c472/packages/core/prototype-targets/install.ts) declares `copy` once. The [initial selector](0032-inputs-and-planning-on-resume.md#where-the-plan-belongs) turns each requested copy in the validated plan into a declaration name, a stable public Step ID and a private target identifying the intended directory and rendered revision. The app checks for aliases to the same destination. aclx validates the targets and rejects duplicate IDs across the entire selection as `INTERNAL` before recording the Operation or dispatching a change.

The shared handler reads the saved selection in two ways.

- `required("playlist")` returns a boolean for a fixed Step. If selected, the app calls `step("playlist", callbacks)`.
- `targets("copy")` returns a read-only list of references for that declaration, including completed copies. The app chooses the order and calls `step(ref, callbacks)` for each. aclx resolves the reference against the saved selection. The validated target accompanies the Step's declared input in its callbacks and identifies the right evidence during Reconciliation.

Separate queries keep the [Video upload](https://github.com/duyquangnvx/aclx/blob/5600d78ad3a0a4b724ef8b5384af3d81a1f0c472/packages/core/prototype-targets/upload.ts) conditional simple. Overloading `required` to also return lists would let an empty list satisfy a JavaScript condition.

Resume ignores newly available destinations. If the app cannot verify an original destination, block that copy and preserve its evidence. A missing copy inside a verified destination may still be safe to create. Apply the [retention and version rules](0030-retaining-recovery-evidence.md#resume-only-verifiable-work) to the saved target and check current conditions before each change.

## Who controls execution

The app determines the required Steps, their order and their business dependencies. It performs each change and verifies its effect. For example, setting a thumbnail and adding a playlist entry both need the video ID. Either can succeed when the other fails.

aclx manages Step identity and history, preserves evidence and prevents repeating completed Steps. It derives the [Operation outcome](0023-run-status-and-operation-outcome.md#combining-evidence-across-runs) and enforces concurrency, [Timeout and Cancellation](0024-one-cooperative-deadline-per-run.md) rules. The app keeps control flow in ordinary code without having to describe a workflow to a scheduler.

## Continue through the same execution path

The caller selects one Operation to resume. Step IDs let the caller inspect progress and understand blockers. The app and aclx together determine which work can proceed. Letting callers select, skip or force individual Steps could bypass business prerequisites or change the original goal.

Commands with explicit Steps share one [`run` handler](https://github.com/duyquangnvx/aclx/blob/9476ff4ae7cae4ca829b82023782d8681b23df48/packages/core/prototype-recovery/upload.ts) between initial execution and Resume. A separate Resume handler would duplicate ordering and prerequisite checks. Requiring the original input for both paths could make a missing video file prevent an independent Playlist insertion.

The app declares [which fields each check and Step needs](0032-inputs-and-planning-on-resume.md#what-each-callback-can-use). Only the initial [Step selection](0032-inputs-and-planning-on-resume.md#where-the-plan-belongs) can use a command-wide plan for explicit Steps. The outer handler [queries the saved selection](#one-declaration-for-several-targets) and offers callbacks through `step`. aclx checks the evidence and provides the callback with the validated input for that Step. For a completed Step, the handler can use its [validated recovery data](#keep-completion-separate-from-the-data-needed-to-continue) without repeating the change or reconstructing the original output. A command with one implicit Step keeps its ordinary input handler.

| Step outcome  | What aclx does during recovery                                         |
| ------------- | ---------------------------------------------------------------------- |
| `not_started` | Allow execution when prerequisites and safety checks pass.             |
| `not_applied` | Evaluate whether another attempt is safe.                              |
| `applied`     | Skip the callback and supply confirmed Step recovery data when needed. |
| `unknown`     | Block execution unless an independent guarantee makes repetition safe. |

Apply the [retry safety rules](0029-retry-safety-and-recovery.md#evaluate-each-proposed-change) and check the [inputs needed for unfinished work](0029-retry-safety-and-recovery.md#input-for-unfinished-work). The app can continue with an independent Step after another fails. Uncertainty blocks the affected Step and any work that relies on the unresolved result. If the app cannot establish independence, it must stop that work. Cancellation, Deadline expiry, a history write failure or an unexpected failure that makes continuation unsafe stops all new dispatches.

For example, a lost playlist insertion reply can coexist with a confirmed video ID and a thumbnail known to be missing. The app can still set the thumbnail when safe. If video creation itself is uncertain, both follow-up Steps must wait.

## Evaluate Idempotency at the level of the proposed change

The [static command declaration](0002-execution-declares-business-effect-statically-and-confirm-not-risk.md) describes the worst case for repeating the whole command. The implicit Step inherits that declaration. The app declares `natural`, `keyed` or `none` for each explicit Step. A command with Idempotency `none` can contain a Step that is safe to repeat on its own.

For HTTP, [RFC 9110 §9.2.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) defines idempotence in terms of the intended effect of repeating a request. aclx applies this distinction to business changes across protocols. An independent keyed write keeps its own key across attempts. Reusing one command key for several writes could cause the affected system to mistake one change for another. For example, [Adyen checks uniqueness across a company account](https://docs.adyen.com/development-resources/api-idempotency/), with separate checks in each region. The app follows the affected system's key rules. aclx [maintains the association between each key and its Step](0029-retry-safety-and-recovery.md#keys-and-the-affected-system) across Runs.

Even a `natural` Step stays skipped once confirmed complete. Repeating a completed thumbnail change during playlist recovery could overwrite a newer edit. Before attempting unfinished work, the app checks the current business prerequisites, including target identity, ownership and any required version. If they no longer hold, stop that Step, report the failure and preserve earlier evidence.

## What survives an interruption

Before dispatching a Step, aclx durably records the intent to execute it. If that fails, the Step cannot start. After execution, aclx records the result and its evidence before starting further Steps. A failure to save the result stops further dispatch. A command with one implicit Step reuses the [existing intent and outcome writes](0023-run-status-and-operation-outcome.md#what-survives-interruption).

| Durable evidence for a Step                              | What the next Run knows                                     |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| The Step is required and has never had a dispatch intent | `not_started`                                               |
| The latest dispatch intent has no recorded result        | `unknown` for that attempt                                  |
| A result was saved                                       | The recorded evidence survives, even if another Step failed |

Each explicit recovery adds a new Run to the same Operation. aclx sets no fixed limit on the number of recovery Runs and checks safety on every attempt. If recovery records the thumbnail as complete and then dies during playlist insertion, the next Run skips the video and thumbnail and evaluates the uncertain insertion.

## Keep completion separate from the data needed to continue

The app declares a typed schema for any [Step recovery data](../../GLOSSARY.md#execution) it needs. aclx validates those fields and saves them atomically with the Step result. Storing the entire handler output or upstream reply by default would retain unrelated data.

Invalid Step recovery data causes an `INTERNAL` failure. Discard the invalid data, stop dispatching new Steps and record whatever independent evidence supports. A confirmed change remains `applied`, and a confirmed absence of change remains `not_applied`. If the invalid data was the only evidence of success after dispatch, the Step is `unknown`.

If video creation is confirmed but the video ID is unavailable, keep the Step `applied` and block Steps that require the ID. During Resume the app can [recover and persist the missing ID](0030-retaining-recovery-evidence.md#resume-only-verifiable-work) by verifying which video belongs to the Operation. If it cannot recover the ID, request human assistance. Repeating the upload to obtain an ID risks a duplicate.

If the process died before recording any evidence of creation, the Step can instead be `unknown`. [Reconciliation](0025-evidence-for-reconciliation.md#when-a-check-is-available) addresses that uncertainty. Looking up missing data for an already confirmed Step leaves its outcome intact.

## Preserve completed work

aclx leaves completed Steps in place when another Step fails. Automatically deleting a video after a thumbnail failure could destroy useful work, and the deletion itself could fail. An app that offers an undo action must make it explicit and apply the appropriate Effect, Confirmation and authorization rules.

## Report the result of resuming an Operation

An execution or recovery Run can succeed only when every required Step is confirmed complete. A [Reconciliation](0025-evidence-for-reconciliation.md#what-a-successful-check-means) Run can succeed with uncertainty remaining. In either case, failure during delivery can still leave the Operation `applied`.

Keep one primary [Error code](0008-expected-failures-are-returned-from-a-closed-catalog.md) for the Run and structured errors for each failed Step. Among ordinary Step failures, the first in execution order is primary. Framework failure and [Cancellation precedence](0024-one-cooperative-deadline-per-run.md#competing-causes) rules still apply. For example, a refused thumbnail change followed by a playlist timeout can leave the Operation `partial`. If recovery completes the thumbnail while the playlist insertion remains uncertain, the outcome becomes `unknown` and that recovery Run fails.

When only blocked Steps remain and no new Step error or other primary failure explains the stop, the framework reports `RESUME_BLOCKED`. Identify each blocked Step and its reason, even when the Run attempted no changes. Derive [Recovery](0029-retry-safety-and-recovery.md#recommend-a-specific-action) from the remaining work and evidence. For example, a missing [thumbnail input](0033-recovery-commands-under-self-operations.md#find-the-inputs-needed-for-resume) can leave the Operation blocked after a successful Playlist insertion. A later Resume with the original image skips that insertion.

aclx reports the Operation ID, Run ID and [progress in this Run and across the Operation](0023-run-status-and-operation-outcome.md#reporting-progress-in-a-resume-envelope). It distinguishes Steps completed earlier from those attempted in this Run, explains missing, uncertain or blocked work and gives the next safe action when needed. Reproducing the original output could require retaining sensitive data or replaying a stream. The recovery report stands on its own. An ordinary read can retrieve the current resource.

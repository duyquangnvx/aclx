# Retry safety depends on the change being attempted

A lost reply and a failure before dispatch can both look like a network error. Repeating the first request could create a second issue. aclx decides whether the proposed change is safe from the evidence for that [Operation step](0026-recovery-tracks-operation-steps.md), then considers whether another attempt would help.

## Who initiates another attempt

Within a Run, aclx never automatically retries a handler, Step or Reconciliation. An app or SDK may retry a protocol request within one invocation when it can establish safety for each attempt. Bound the attempts even without a Timeout, respect upstream waits, and stop on [Cancellation or Deadline expiry](0024-one-cooperative-deadline-per-run.md#what-expiry-means). Resending a chunk within a verified upload session can be safe even when restarting video creation could create a duplicate.

Across Runs, only an explicit caller request can continue work. The caller selects the Operation or repeats a keyed command with its [scoped key and compatible input](0020-operation-identity-across-runs.md#recognizing-the-same-intent). Startup and history inspection never dispatch work. Each Run that can write must satisfy the command's Confirmation rule again. A previous `--yes` grants nothing to this Run. Read-only Reconciliation needs no Confirmation.

For HTTP, [RFC 9110 §9.2.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) advises clients against automatically retrying a non-idempotent method unless the semantics are idempotent or the original request provably never applied. It also advises against another automatic retry after a failed automatic retry. Both are SHOULD NOT provisions. The framework's choice to leave protocol retries to the app applies across protocols.

## Evaluate each proposed change

Use [accumulated evidence](0023-run-status-and-operation-outcome.md#combining-evidence-across-runs). A setup failure in the latest Run cannot clear an earlier uncertain dispatch. Apply the command's Idempotency to an implicit Step and each explicit Step's own Idempotency otherwise.

| Step outcome  | `natural` | `keyed`                        | `none` |
| ------------- | --------- | ------------------------------ | ------ |
| `not_started` | Allow     | Allow                          | Allow  |
| `not_applied` | Allow     | Allow                          | Allow  |
| `unknown`     | Allow     | Require current Key protection | Block  |
| `applied`     | Skip      | Skip                           | Skip   |

Every allowed dispatch still requires [usable history and ownership](0027-operation-ownership-in-local-history.md), [matching scope and current authority](0022-operation-history-is-local-to-a-user-and-cli.md#acting-on-an-operation), Confirmation where required, the original intent, valid keys where required and current business prerequisites. Check again at execution. Advice can become stale.

For `partial`, resume the Operation. Preserve completed Steps even if the command is `natural`. If an Operation is already `applied`, return its completion information for a compatible repeat without invoking the execution handler or requiring live Key protection. The [recovery report](0026-recovery-tracks-operation-steps.md#report-the-result-of-resuming-an-operation) need not reproduce the original output.

## Keys and the affected system

A caller executing a `keyed` command must supply its original Idempotency key on every ordinary invocation. Reject a missing key with `INVALID_INPUT` before dispatch. A dry run needs no key. The implicit Step uses the caller's key unchanged. With explicit Steps, the caller's command key identifies the Operation when the command is keyed. The app supplies a separate stable key for each independent keyed Step, even inside a command with Idempotency `none`. aclx [records the key and request evidence](0030-retaining-recovery-evidence.md#preserve-evidence-before-a-reply-can-be-lost) before first dispatch and reuses the key across Runs. Never substitute a fresh key for a missing or expired one.

Before relying on deduplication, the app must establish that the original key covers this actual request, actor and target under the affected system's rules. Check the namespace, request equivalence, current authority and guaranteed validity window. If any part is uncertain, assume no protection. Two local Operations in different commands or scopes could collide under [Adyen's company-wide uniqueness rules](https://docs.adyen.com/development-resources/api-idempotency/). A switch to another region can instead lose coverage. A local match proves neither that the key belongs to this change remotely nor that the caller may retrieve a prior result.

The [HTTP Idempotency-Key Internet-Draft §§2.2–2.5](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header-09#section-2.2) describes uniqueness, expiry and request comparison. It remains a draft. For example, [Stripe API v1](https://docs.stripe.com/api/idempotent_requests) can treat a reused key as new after pruning it. A matching local fingerprint cannot protect an `unknown` Step after expiry. With [proof of no effect, including no pending change](0025-evidence-for-reconciliation.md#evidence-depends-on-the-goal), another attempt can use the same expired key if the backend still accepts it for this request.

## Input for unfinished work

Repeating a keyed command requires [full Input compatibility](0028-input-compatibility-for-keyed-commands.md). Explicit Resume by Operation ID requires only the inputs and evidence needed for [common checks and unfinished work](0032-inputs-and-planning-on-resume.md#what-each-callback-can-use). For every Idempotency mode, the app must establish that these inputs still represent the original intent. Block the affected work if a required input changed or cannot be verified.

For `yt video upload`, a confirmed Video ID can suffice to add a Playlist entry after the video file disappears. A replacement thumbnail with different bytes blocks the outstanding thumbnail Step. An independent Playlist Step may still proceed. Once the thumbnail is complete, its file no longer matters to that Playlist Step.

## Recommend a specific action

Every Recovery includes `strategy` and `target`. Put the intended action in `target.action` and include `target.operationId` when the target is a specific Operation. Keep this information even when a [safe invocation](0008-expected-failures-are-returned-from-a-closed-catalog.md#consequences) cannot be rendered. Step IDs explain blockers. The caller selects the Operation as a whole.

For example, if checking an uncertain create fails transiently, the caller can branch on the following Recovery even without a rendered command.

```json
{
  "strategy": "retry",
  "target": { "action": "reconcile", "operationId": "op7" }
}
```

| Strategy         | Target and use                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `retry`          | Repeat the indicated safe action after a recoverable failure, respecting any requested wait. A transient failure of a check targets that check alone. |
| `retry_same_key` | Repeat a safe keyed command with the original key and compatible input.                                                                               |
| `resume`         | Continue the selected Operation when unfinished Steps can progress safely.                                                                            |
| `reconcile`      | Check uncertain effects of that Operation when a supported check can help. Wait when the system reports pending work.                                 |
| `correct_input`  | Correct the indicated invocation. Changed business input cannot replace the original intent.                                                          |
| `manual`         | Seek evidence, access or human intervention when the caller cannot proceed safely.                                                                    |
| `none`           | No recommended action, including a confirmed completion despite a delivery failure.                                                                   |

Respect [code-specific rules](0008-expected-failures-are-returned-from-a-closed-catalog.md#consequences). Prefer a useful, independently safe retry over an optional check for a transient failure. Pending processing calls for waiting and checking again. If repetition is unsafe, follow the [available evidence and checks](0025-evidence-for-reconciliation.md#guidance-after-a-check). For `ztask issue create`, a single matching title after a lost reply cannot establish creation. Without a useful check or independent protection, recommend `manual`. A `CONFLICT` alone never establishes that Reconciliation is available.

After explicit Cancellation, never recommend a write. Recommend a useful check for unresolved effects, or `manual` if none can help. Recommend `none` for confirmed completion or confirmed absence of effects. A later explicit request still undergoes the usual safety checks.

## Guard handler suggestions

A handler can choose only among safe, supported actions. Reject statically detectable violations in the types and validate every override at runtime against the accumulated evidence, capabilities and target. A handler's [`next()`](0013-next-names-its-target-by-command-path-and-types-it-through-the-input-export.md) can suggest only a read for verification or evidence gathering. A write such as `issue reopen` cannot stand in for Reconciliation. Retry and Resume of writes go through the framework for the original Operation.

Drop unsafe or unsupported advice, warn and use framework-derived Recovery. Preserve the original Error code and business evidence. Replacing the failure with a suggestion error would hide what actually happened.

# Operation history follows the declared Effect and the caller's intent

For a new intent, aclx records every `write` and `destructive` command and leaves ordinary `read` commands out of [Operation history](../../GLOSSARY.md#execution). This applies to app and framework commands alike, except for [framework administration of history itself](0030-retaining-recovery-evidence.md#deletion-and-loss). Neither the developer nor the caller can opt out. An agent can then rely on history after losing a result, even when the command is safe to repeat.

## Starting an Operation

[ADR 0020](0020-operation-identity-across-runs.md) sets the creation point. The framework uses the declared [Effect](0002-execution-declares-business-effect-statically-and-confirm-not-risk.md) because the actual change may only become known after the handler starts. Keep the record even if the handler finds nothing to change or returns a failure with `not_applied`.

For example, [skill installation and removal](0011-a-skill-is-rendered-once-for-every-harness-and-installed-as-an-owned-copy.md) can stop between two target directories despite natural Idempotency. Both commands keep history even when every target is already in the desired state. Checking skill status leaves history untouched.

Delivery choices are independent of history. A write that returns a [bare Payload](0001-success-on-stdout-failure-envelope-on-stderr.md) remains discoverable through history. A read that produces an Artifact or writes to a caller-selected path still skips history. Discovery retains its [fast path](0004-discovery-runs-before-the-app-and-context-never-fails.md).

## Continuing an Operation

An explicit retry, recovery or compatible repeat with a matching scoped Idempotency key adds a Run to the existing Operation. Once the framework has identified the Operation and established access, it records the attempt even if setup fails before the handler starts. For example, an `AUTH_REQUIRED` failure during Dependencies setup explains why recovery stopped while leaving the earlier business outcome intact.

Reconciliation also adds a Run because checking the affected system can supply new evidence. Listing history or reading a stored status adds nothing, so inspecting an Operation cannot change its history.

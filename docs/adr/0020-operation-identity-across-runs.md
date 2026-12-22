# An Operation keeps its identity across Runs

The framework assigns a tracked [Operation](../../GLOSSARY.md#execution) an `operationId` distinct from every `runId`, including the first. A caller can lose the first Envelope and continue the same intent through another Run. Reusing the first Run's ID would make that one invocation special and blur which Run produced an [Artifact](0003-one-project-workspace-owned-by-core.md).

## When identity begins

For a Run that [starts an Operation](0021-operation-history-follows-effect-and-intent.md), the framework durably records it immediately before calling the execution handler for the first time. Input validation, Resource resolution, Confirmation, Dependencies setup and any declared plan must succeed first. A dry run stops at the plan. If recording fails, the handler cannot start.

This ordering leaves a record even if the process dies before returning an Envelope. The record alone cannot prove that the handler ran or a remote change took effect.

## Recognizing the same intent

Two independent creates can have identical input. Even a single matching history entry is only a candidate until the caller explicitly selects the Operation or repeats its Idempotency key for the same command in the same scope.

With a matching key and [compatible input](0028-input-compatibility-for-keyed-commands.md), the new Run belongs to the existing Operation. Identifying the Operation leaves a separate retry decision because the backend's protection may have expired.

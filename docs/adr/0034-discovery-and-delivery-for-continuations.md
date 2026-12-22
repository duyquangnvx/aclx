# Describe Resume before lookup and report completion after continuation

An agent can discover Resume before it knows which Operation to select. A caller repeating a keyed command can discover only at execution time that the original Run already streamed its result. Keep [Discovery](0004-discovery-runs-before-the-app-and-context-never-fails.md) independent of history and declare both possible successes of a keyed command up front.

## Before selecting an Operation

`self operations resume --schema` describes the same command with an absent, valid or unknown ID. This excerpt shows the selector, input and execution fields of `data`.

```json
{
  "command": "self operations resume",
  "selector": {
    "operationId": { "type": "string", "aclx-positional": 0 }
  },
  "input": { "type": "object", "aclx-fieldsFrom": "originalCommand" },
  "execution": {
    "effect": "destructive",
    "idempotency": "none",
    "confirm": "conditional",
    "dryRun": false,
    "timeoutMs": "originalCommand"
  }
}
```

Use the [worst case](0002-execution-declares-business-effect-statically-and-confirm-not-risk.md) even in help and group indexes. Resume could continue a destructive change and promises no general protection against repeating it. The original command and the unfinished Steps determine the [actual checks](0029-retry-safety-and-recovery.md#evaluate-each-proposed-change). Resume takes no caller key and offers no dry run.

`"originalCommand"` means to consult the current declaration at the recorded Command path. A numeric ceiling there limits the new Run, while `null` means no command ceiling. The shorter of that ceiling and the caller's Timeout applies [from Run start](0024-one-cooperative-deadline-per-run.md#what-counts). Count lookup time even if the limit is learned afterwards.

## After selection

[Show](0033-recovery-commands-under-self-operations.md#find-the-inputs-needed-for-resume) reports the recorded Command path. When the command exists, `data.execution` describes its current Effect, Idempotency, Confirmation rule and Timeout. Check [each action's compatibility](0035-recovery-across-cli-upgrades.md#inspect-without-continuing) before using `data.actions.resume.needs` and the original command's `--schema` for field names and wire types. A conditional rule still needs evaluation at execution.

The required positional selector belongs to aclx. For Resume, only original command fields go into the flat Input document. For example, in `self operations resume op8 --input -` with stdin `{"operationId":"external-123"}`, `op8` selects the local Operation and `external-123` supplies an app field if requested. Neither can override the other.

[JSON Schema Draft 2020-12 Core §4.3.1](https://json-schema.org/draft/2020-12/json-schema-core#section-4.3.1) recommends treating unknown keywords as annotations. A generic validator can check the object shape. aclx interprets `aclx-fieldsFrom` and enforces the field selection after lookup.

Recompute the needs under [ownership](0027-operation-ownership-in-local-history.md#acquire-and-release-ownership). Reject any field outside their union with `INVALID_INPUT` before dispatch, even if a previous inspection requested it. Supply a shared field once even if several checks use it. Apply the [input rules for Resume](0032-inputs-and-planning-on-resume.md#what-each-callback-can-use) without filling gaps from today's defaults or resolving unrelated Resources.

For example, a confirmed Video and a verified Video ID allow an independent Playlist insertion after the source file disappears. Omit the Video file. If a required shared account is missing, the Run cannot proceed. If only a required thumbnail image is missing, the Playlist insertion can proceed and the [failed Resume](0023-run-status-and-operation-outcome.md#reporting-progress-in-a-resume-envelope) explains the remaining blocker.

## Declare the possible successes

Each of `output.data`, `output.plan` and `output.completion` in a leaf schema holds a JSON Schema or `null` for an unavailable branch. Preserve the app's output declaration for `data`. The framework supplies the [Completion report](../../GLOSSARY.md#output) schema. Exactly one of the three keys appears alongside `ok: true` and `meta` in a success Envelope.

| Invocation                                       | Success Envelope branch |
| ------------------------------------------------ | ----------------------- |
| Ordinary read or first execution of a new intent | `data`                  |
| Dry run of a command that declares a plan        | `plan`                  |
| Compatible keyed repeat or explicit Resume       | `completion`            |

The original keyed command advertises both `data` and `completion`. Resume advertises only `completion`. A non-keyed original command never returns `completion` on its own path. Reconciliation returns its own [check result](0025-evidence-for-reconciliation.md#what-a-successful-check-means) under `data`.

The deciding fact is whether this Run continues an existing Operation, even if it executes a handler or could reconstruct the original result. Apply the same rule after losing the [atomic creation race](0032-inputs-and-planning-on-resume.md#where-the-plan-belongs). A continuation can succeed only when the whole goal is confirmed. For example, the following excerpt omits common metadata.

```json
{
  "ok": true,
  "completion": {
    "completedEarlier": ["video", "thumbnail"],
    "completedNow": ["playlist"]
  },
  "meta": {
    "runId": "run3",
    "operation": { "operationId": "op8", "outcome": "applied" }
  }
}
```

Partition the required Step IDs by when completion was established. Include both arrays even when empty. A compatible repeat of an already completed Operation has an empty `completedNow` and skips the execution handler. Keep [private evidence](0030-retaining-recovery-evidence.md#separate-storage-from-inspection) out of the report. Apply the usual [Output budget](0009-an-oversized-result-fails-and-is-kept-never-truncated-or-reshaped.md) to the whole Envelope.

## When the caller requests the original result

[RFC 9110 §9.2.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) distinguishes the intended effect of an idempotent HTTP request from the response, which can differ. The following delivery rules are aclx choices. History excludes the original output. Sending a JSON report into a binary pipe would corrupt it, and empty success could be mistaken for a valid empty stream.

Validate flags for the invoked command as usual. Resume has no `data` to select, project or deliver. On the original keyed command, a valid `--value`, `--output -`, `--output <path>` or explicit `--fields` requests the original result. Keep those controls outside [Input compatibility](0028-input-compatibility-for-keyed-commands.md). Preserve the ordinary Confirmation, access, ownership and compatibility checks.

Once a compatible repeat is established, refuse such a request **before dispatching any further change**, even when unfinished Steps could run. Report [`OUTPUT_UNAVAILABLE`](0008-expected-failures-are-returned-from-a-closed-catalog.md#consequences) on stderr, leave stdout empty and any destination file untouched, and omit `meta.payload`. This Run's `error.outcome` is `not_started`. Preserve `meta.operation.outcome`.

- After a completed stream, the Operation stays `applied` and Recovery recommends `none`. A compatible repeat without those flags can obtain the Completion report. It cannot replay the bytes.
- For unfinished work, derive [Recovery](0029-retry-safety-and-recovery.md#recommend-a-specific-action) from the evidence. Recommend Resume of the same Operation when safe. Removing a delivery flag grants no permission to repeat a change.

## Narrow the result

Shell callers check the exit code and delivery mode before parsing stdout. For a success Envelope, branch on the presence of the top-level key, even if the value in `data` is null. For a failed stream, follow the [rules for bytes already written](0031-history-failure-after-delivery-begins.md#payload-already-on-stdout).

The [typed caller](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md) gets only the possible successes below, each with the reachable failure variants. A flag known only at runtime gives the union of its possible results.

| Known invocation                                    | Success in `result.envelope`                 |
| --------------------------------------------------- | -------------------------------------------- |
| Ordinary non-keyed command                          | `Success<Data>`                              |
| Ordinary keyed command with no original-result flag | `Success<Data> \| Completion`                |
| Dry run                                             | `DryRun<Plan>`                               |
| Explicit Resume                                     | `Completion`                                 |
| Collection with explicit `--fields`                 | `Success<ProjectedData>` for inline delivery |
| `--output <path>`                                   | `Success<FileRef>`                           |
| `--output -`                                        | `null`                                       |

Here `Completion` is the success Envelope carrying the report. After checking `ok` on an ordinary keyed Envelope, use `"completion" in envelope` to select it. Only that variant declares the property, since [TypeScript retains optional properties on both sides of an `in` check](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#the-in-operator-narrowing). A Payload request that fails still returns a failure Envelope. The argv-only `--value` keeps its runtime check.

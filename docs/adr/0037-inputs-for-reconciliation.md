# Separate Original input from Check input during Reconciliation

After a lost creation reply, an agent can suggest an issue ID to investigate. After a lost Playlist insertion reply, it may need to supply the original account again. Treating both values as [Original input](../../GLOSSARY.md#execution) would prevent the agent from trying another candidate. Treating both as [Check input](../../GLOSSARY.md#failure) would let the caller change the target of the check.

## Declare one check per command

A command with an implicit Step and a command with several explicit Steps use the same `recovery.reconcile` declaration. The check can query several systems and return [findings for the effects it checks](0025-evidence-for-reconciliation.md#what-a-successful-check-means). The app declares three things.

- `fields` selects the original command fields the check itself uses. Cover these and the scope resolver's selection with [retained values or comparison evidence](0030-retaining-recovery-evidence.md#preserve-evidence-before-a-reply-can-be-lost) when creating the Operation.
- `input` declares the required and optional Check input fields using the usual [Zod input rules](0005-schemas-are-zod-and-resource-types-resolve-after-a-pure-parse.md). For example, the app can declare `candidateIssueId: z.string().min(1).optional()`. A framework-wide candidate string would prescribe a single kind of search.
- `check` receives its verified selection as `original` and the validated Check input as `input`, both typed from those declarations. It also receives the relevant evidence, the Run's signal and any Dependencies. The scope resolver receives only its own selection of Original input. Neither callback gains access to an extra original field just because the other uses it.

Check input belongs to this Run. Never reuse a previous candidate automatically. Only [declared, validated evidence](0030-retaining-recovery-evidence.md#separate-storage-from-inspection) may survive the check as business evidence. A caller's assertion alone cannot establish that the write took effect.

## Discover the two schemas

The original command's `--schema` publishes `data.execution.recovery.reconcile` as `null` for an unsupported check. Otherwise it publishes the selected field names and the Check input schema. For example, a declaration for `issue create` could publish the following value.

```json
{
  "fields": ["project"],
  "input": {
    "type": "object",
    "properties": { "candidateIssueId": { "type": "string", "minLength": 1 } },
    "additionalProperties": false
  }
}
```

Use the original command's `data.input` for the wire types of Original input, including scope fields. Use [inspection](#inspect-each-action-independently) to identify the fields the caller still needs to supply. For Check input, use the schema above, including optional fields.

`self operations reconcile --schema` stays the same with an absent, valid or unknown ID. Like [Resume](0034-discovery-and-delivery-for-continuations.md#before-selecting-an-operation), it binds the required Operation ID separately and uses the installed command's Timeout ceiling from Run start. It declares a read with no Confirmation, dry run or caller key. This excerpt shows the static selector and Input document.

```json
{
  "selector": { "operationId": { "type": "string", "aclx-positional": 0 } },
  "input": {
    "type": "object",
    "properties": {
      "original": { "type": "object", "aclx-fieldsFrom": "originalCommand" },
      "check": {
        "type": "object",
        "aclx-fieldsFrom": "originalCommand.execution.recovery.reconcile.input"
      }
    },
    "additionalProperties": false
  }
}
```

[JSON Schema Draft 2020-12 Validation §6.5.3](https://json-schema.org/draft/2020-12/json-schema-validation#section-6.5.3) defines which object properties must be present. An omitted `required` has the effect of an empty list. [Core §4.3.1](https://json-schema.org/draft/2020-12/json-schema-core#section-4.3.1) recommends treating unknown keywords as annotations. The source references and checks after lookup are aclx conventions. A generic validator alone cannot enforce the selected Operation's requirements.

## Inspect each action independently

Suppose `yt video upload` confirmed a Video and lost the reply to a Playlist insertion. The installed version can [check the earlier goal](0035-recovery-across-cli-upgrades.md#identify-the-goal) but cannot Resume it. History holds only a fingerprint of the original account. Offline `self operations show op8` can report the following excerpt from `data`.

```json
{
  "command": "video upload",
  "actions": {
    "resume": { "available": false, "reason": "operation_incompatible", "needs": null },
    "reconcile": { "available": true, "needs": { "original": ["account"], "check": [] } }
  }
}
```

For `original`, combine the fields needed for scope and the check. List each missing field once. A usable retained value satisfies the requirement. A fingerprint alone requires the caller to supply the value. For `check`, list only required fields. An empty array means the group requires no additional input. Never expose protected values or comparison evidence.

If inspection already establishes that a required original field cannot be verified, report `available: false`, `reason: "input_unverifiable"` and `needs: null` for Reconciliation. Asking for the account cannot replace missing comparison evidence. Offline inspection uses no credentials or Dependencies. Availability still depends on checks at execution.

## Supply one document

Use `--input <path>` or `--input -`. Omit either group when unused, or the entire document when no input is needed. The upload example needs only `{"original":{"account":"studio"}}`. No Video file or new upload is involved.

When history can verify the original project but needs the caller to supply it, these shell and [typed test](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md#test-recovery-as-a-fresh-caller) calls exercise the same Binding.

```bash
ztask self operations reconcile op7 --input - <<'JSON'
{"original":{"project":"ACLX"},"check":{"candidateIssueId":"ACLX-123"}}
JSON
```

```ts
await client.run("self operations reconcile", {
  operationId: "op7",
  input: {
    original: { project: "ACLX" },
    check: { candidateIssueId: "ACLX-123" },
  },
});
```

The client renders the selector as a positional and the document on stdin. Types check the selector, the two groups, flags and result. Lookup determines the command and therefore the field checks at runtime. Equal field names in different groups remain independent. Even a field named `operationId` inside either group cannot select the Operation.

## Verify before checking

1. [Acquire ownership and record one Run](0036-one-run-for-execution-and-recovery.md#route-by-the-requested-work). Recheck the action and compute the required fields again. A previous inspection may be stale.
2. Reject unknown groups, original fields outside the current missing set and undeclared check fields. Validate both groups, including required fields even when a group was omitted. Verify Original input against the recorded choices without applying today's defaults. A missing required field stops the whole check. Declare a lead optional if the check can still investigate without it.
3. Build fresh Dependencies once if declared. Require [matching scope and current authority](0022-operation-history-is-local-to-a-user-and-cli.md#acting-on-an-operation). Run one logical check under the same Deadline. [Validate and commit findings together](0025-evidence-for-reconciliation.md#interruption-during-a-check).

Apply the [existing refusal catalog](0008-expected-failures-are-returned-from-a-closed-catalog.md#recovery-refusals). Before the check starts, a failure reports `error.outcome: "not_started"`. A failed read in progress reports `not_applied`. Preserve the accumulated Operation outcome in the absence of new evidence.

| Situation                                                   | Error code                                              | Recovery strategy |
| ----------------------------------------------------------- | ------------------------------------------------------- | ----------------- |
| Missing required input, invalid schema value or extra field | `INVALID_INPUT`                                         | `correct_input`   |
| Valid Original input demonstrably differs                   | `CONFLICT` with `meta.refusal: "input_changed"`         | `correct_input`   |
| Original input cannot be verified                           | `INPUT_COMPATIBILITY_UNKNOWN` with the comparison cause | `manual`          |
| Sign-in required                                            | `AUTH_REQUIRED`                                         | `manual`          |
| Scope differs or current permission is missing              | `PERMISSION_DENIED`                                     | `manual`          |
| Transient lookup failure in the affected system             | `UNAVAILABLE`                                           | `retry`           |

Report safe issue paths such as `["original", "account"]` and `["check", "candidateIssueId"]` for invalid input. Target `correct_input` and `retry` at `reconcile` with the same Operation ID. Keep the [structured target](0029-retry-safety-and-recovery.md#recommend-a-specific-action) even when rendering the invocation would disclose protected data.

A successful lookup can show a title match or an issue created by a different request. Either observation alone warrants `inconclusive` with `insufficient_evidence` for this creation. A trusted receipt linking the creation to the request can establish `applied`. Test both findings and a failed lookup against simulated Dependencies from a fresh client. Count remote writes to verify that checking never repeats the creation or Playlist insertion.

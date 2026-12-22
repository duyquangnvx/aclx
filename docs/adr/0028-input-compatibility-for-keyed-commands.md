# Compare the business input of a keyed command after parsing

When an [Idempotency key matches in scope](0022-operation-history-is-local-to-a-user-and-cli.md#acting-on-an-operation), aclx compares all command input fields after [Binding](0006-each-field-has-one-argv-form-and-sources-never-override.md) and [schema validation](0005-schemas-are-zod-and-resource-types-resolve-after-a-pure-parse.md), including defaults and transforms. Two agents can express the same intent through different shell arguments or an Input document. Allowing an app to exclude fields could hide a change to the intended effect.

## Comparing ordinary values

For example, if the schema trims a title and defaults priority to 3, supplying `" Release "` and omitting priority is equivalent to supplying `"Release"` and priority 3. A schema that preserves whitespace keeps the two titles distinct.

Compare parsed values by type and structure. Object member order is immaterial and array order matters, consistent with the [JSON data model](https://www.rfc-editor.org/rfc/rfc8259.html#section-1). The numbers `1` and `1.0` are equal. The string `"1"` differs from either. Absence differs from `null`. Preserve case, whitespace and Unicode sequences unless the schema transforms them.

Execution and delivery controls such as `--timeout`, `--yes`, `--verbose`, `--debug`, `--output` and `--value` are outside the comparison. Compare the parsed contents supplied through `--input`. The key itself selects an Operation. A dry run [creates no Operation](0020-operation-identity-across-runs.md#when-identity-begins).

Defaults and transforms on keyed commands must be deterministic for the same supplied input. If a default produces a different timestamp on each call, the resulting inputs differ even when the arguments match. Manage values generated once for an Operation in its lifecycle.

## Include business choices made outside argv

The app explicitly declares and validates values from [Dependencies](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md) that determine the intended change, such as a configured currency or the template used to generate a message. Include those effective values in the comparison. Keep credentials, the environment as a whole and the Dependencies object out of the fingerprint. Actor and target identities belong to [Operation scope](0022-operation-history-is-local-to-a-user-and-cli.md#establishing-the-scope).

A plan can change as work progresses. For example, after installing one copy of a skill, the next plan may have one fewer directory to update. Compare the declared business input and check scope separately. Reassess the target's current state before execution without fingerprinting the entire plan.

## Evidence for comparison

Store a versioned [Input fingerprint](../../GLOSSARY.md#execution) with the Operation. Keeping the whole input for comparison would retain potentially sensitive values. The data needed to [resume unfinished work](0026-recovery-tracks-operation-steps.md#keep-completion-separate-from-the-data-needed-to-continue) is a separate concern.

Use the [JSON Canonicalization Scheme in Informational RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.html#section-3) for values in its domain. Encode supported extensions with explicit types before canonicalization. A valid `Date` represents an instant in UTC, a `BigInt` uses decimal digits with its sign, and `undefined` and negative zero each have distinct representations. An ordinary JSON object must remain distinguishable from every typed representation. In particular, an absent field, explicit `undefined` and `null` are distinct.

Reject non-finite numbers. Ordinary value comparison does not support `Map`, `Set` or arbitrary class instances. Serializing two different maps as empty objects could incorrectly establish a match. If the first keyed Run cannot produce a complete fingerprint, stop before executing the change.

## Compare what the handler will read

An [Input document or a file flag for a string](0006-each-field-has-one-argv-form-and-sources-never-override.md) supplies ordinary values. Compare those values after parsing, regardless of whether they came from argv, a file or stdin.

For `t.file()` and `t.image()`, include the Resource type, resolved MIME type and all content bytes. A replacement can keep the same path, size and modification time while changing the content. Conversely, moving identical content to another path preserves compatibility if the type and MIME type stay the same. If the name or path affects the business change, the app must declare it as a separate input field. A keyed command cannot silently derive that change from `Source.path`.

For example, a text file and stdin can supply identical bytes to `t.file()` yet have different MIME types. A string supplied through a file flag has no such MIME distinction.

## Keep the input stable within a Run

When a Run needs a fingerprint, use one stable snapshot for Resource validation, fingerprinting and all subsequent reads by the app. Reopening the original path could execute a change on different bytes. If aclx cannot secure the snapshot, stop before dispatch. Ordinary reads retain lazy access.

Stream large inputs into temporary storage while computing the fingerprint. Consume stdin once and allow the handler to read the snapshot again. This trades temporary disk space for bounded memory during fingerprinting. Clean up the snapshot at the end of the Run. Keep its contents out of Operation history and follow the [snapshot protection and crash cleanup rules](0030-retaining-recovery-evidence.md#protect-comparisons-and-temporary-input).

A custom Resource type used in a fingerprinted Run must supply a deterministic representation covering all data that determines the change and provide consistent reads. The framework validates and canonicalizes the representation, computes the versioned fingerprint and compares it with history. Reject unsupported Resource types before execution with a key.

## Protect the fingerprint

Use [HMAC](https://www.rfc-editor.org/rfc/rfc2104.html) with SHA-256 through [Node's crypto module](https://nodejs.org/download/release/v24.16.0/docs/api/crypto.html#cryptocreatehmacalgorithm-key-options). Each OS user and CLI identity has a [versioned local secret](0030-retaining-recovery-evidence.md#protect-comparisons-and-temporary-input) stored separately from the history database. Keep it out of Envelopes, Artifacts and diagnostic logs. This limits what someone with only a database copy can learn by guessing inputs. It offers no such protection to someone who can also read the secret.

If the original secret is lost, comparison against a fingerprint made with it is `indeterminate`. A new secret cannot establish a match or a difference against the old fingerprint.

## Compare across releases

Record both the framework's [Fingerprint version and the app's Input semantics version](../../GLOSSARY.md#execution). The framework changes its version when the representation or fingerprint algorithm changes. The app must change its version when the meaning of the command input changes, even if its shape stays the same. A help-only release leaves both versions intact.

Establish whether the versions can be compared reliably before interpreting a fingerprint difference. If the framework cannot compare the representations or the app's input meanings, the result is `indeterminate`. A change in CLI version alone does not invalidate the evidence.

## Compare before dispatch

Bind and validate input, take the required Resource snapshots, resolve scope and any additional business input, and compute the fingerprint outside the SQLite write transaction. Large file reads must not hold up unrelated writers.

Perform the scoped lookup and comparison in the [same short transaction](0027-operation-ownership-in-local-history.md#exclusion-follows-the-operation). For new work, save the fingerprint and both versions with the [initial Operation record](0020-operation-identity-across-runs.md#when-identity-begins) after the required preflight checks. For an existing Operation, check the [Operation semantics version](0035-recovery-across-cli-upgrades.md#identify-the-goal) before interpreting the input comparison. Never dispatch a business change until the comparison and all remaining safety checks permit it.

## What the evidence permits

| Input compatibility | Consequence                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `compatible`        | Continue evaluating the existing Operation's safety conditions.                                                       |
| `incompatible`      | Reject the changed input with `CONFLICT`.                                                                             |
| `indeterminate`     | Stop with [`INPUT_COMPATIBILITY_UNKNOWN`](0008-expected-failures-are-returned-from-a-closed-catalog.md#consequences). |

Neither refusal creates another Operation under the same key. Never suggest a fresh key automatically because it could duplicate the original change. A match leaves Confirmation, current authority, scope, ownership, previous effects and the affected system's key protection to be checked separately.

These comparison rules are aclx policy. The [HTTP Idempotency-Key draft, sections 2.2–2.5](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header-09#section-2.2) leaves fingerprinting to the resource. [Stripe API v1](https://docs.stripe.com/api/idempotent_requests) illustrates parameter comparison and the separate lifetime of key protection.

# Keep the evidence needed to continue an Operation

A fresh agent may need only a Video ID and a Playlist ID to finish an upload. Saving the entire invocation would keep the video, its description and possibly credentials. Keep the evidence needed to identify the intent, assess each proposed change and recover confirmed results. Ask for missing input again when needed.

## Separate storage from inspection

The framework owns the [local history](0022-operation-history-is-local-to-a-user-and-cli.md). The app declares typed fields for the business data it needs to retain and explicitly identifies the safe subset for offline inspection. Validate before saving. A field can be safe to store privately and still be inappropriate to show an agent without a sign-in.

| Treatment                | Examples                                                                                                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Available for inspection | Operation, Run and Step IDs, Command path, timestamps, safe scope labels, status, outcomes, Error codes and structured reasons for blockers                                                                                              |
| Internal by default      | Scope and lookup evidence, original keys, fingerprints and versions, selected input fields, request evidence and [Step recovery data](0026-recovery-tracks-operation-steps.md#keep-completion-separate-from-the-data-needed-to-continue) |
| Excluded from history    | Raw argv, stdin, file contents, complete input, output or upstream replies, free-form messages, stack traces, credentials and sensitive values                                                                                           |

Keep Idempotency keys, fingerprints and secrets out of inspection, diagnostics and suggested commands, including their argv and stdin forms. Report safe comparison reasons. Omit the suggested invocation if it would disclose protected data. An [Artifact](0003-one-project-workspace-owned-by-core.md) can be referenced independently. Its contents stay outside history.

[RFC 6750 §5.3](https://www.rfc-editor.org/rfc/rfc6750.html#section-5.3) requires OAuth clients to protect bearer tokens against disclosure. An upload session URL that confers access also needs protection. The app can retain a safe reference to its own secret store. The broader exclusions above are aclx policy informed by [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude).

## Preserve evidence before a reply can be lost

With the [initial set of Steps](0026-recovery-tracks-operation-steps.md#identify-the-required-steps-before-the-first-change), preserve the original input choices that determine each Step, even one that has yet to start. The app identifies these choices for every Idempotency mode. aclx retains declared safe values or versioned fingerprints for later comparison. Bind values that depend on earlier Steps to their verified results as they become available.

Before dispatch, commit the Step intent with any available correlation identifier and the evidence needed to recognize the actual request. For a keyed Step, keep the exact original key, its remote namespace and target, evidence of request equivalence and the timing and basis for any guaranteed protection window. Idempotency keys must be non-sensitive identifiers. Keep each [independent Step key](0029-retry-safety-and-recovery.md#keys-and-the-affected-system) associated with its Step. A missing required key blocks that Step.

Recheck protection at dispatch. For example, [Adyen](https://docs.adyen.com/development-resources/api-idempotency/#key-scope-and-validity-time) checks keys at company account level and can miss duplicates across regions. Treat uncertain coverage as absent. An expired upload session alone says nothing about whether creation succeeded. Apply the [retry rules](0029-retry-safety-and-recovery.md#evaluate-each-proposed-change) before starting another upload.

## Resume only verifiable work

A repeated keyed command still requires [full Input compatibility](0028-input-compatibility-for-keyed-commands.md). For Resume by Operation ID, verify the [fields needed for common checks and unfinished Steps](0032-inputs-and-planning-on-resume.md#what-each-callback-can-use).

- Renewed credentials can establish [current authority in the original scope](0022-operation-history-is-local-to-a-user-and-cli.md#acting-on-an-operation). For a secret that determines the change itself, ask for it again and compare its fingerprint.
- Ask for missing file or stdin content again when needed. A changed thumbnail blocks that Step. A verified Video ID and the original Playlist ID can suffice for an independent insertion even if the original video file has disappeared.
- During Resume, the app may use a read-only lookup to recover missing data for a confirmed Step. Verify the association with the Operation, validate and commit the recovered fields under ownership before dependent work. Preserve `applied`. For an uncertain creation, use [Reconciliation](0025-evidence-for-reconciliation.md#evidence-depends-on-the-goal). Even one matching issue title cannot establish which request created it. Recommend `manual` when no useful check or safe attempt remains.

The app records a [Recovery data version](../../GLOSSARY.md#execution) for its retained data. It must understand the recorded meaning and validate the old shape before reuse. A CLI upgrade alone changes no evidence. Unsupported data or unverifiable input blocks dependent work while safe metadata and independent Steps remain available. aclx supplies no migration engine.

## Protect comparisons and temporary input

Restrict storage to the OS user, including database side files, snapshots and the separate fingerprint secret. Use POSIX directories `0700` and files `0600`, or equivalent access controls. This leaves other processes of the same user within the trust model. aclx does not require database encryption.

On first need, generate 32 bytes with [Node's randomBytes](https://nodejs.org/download/release/v24.16.0/docs/api/crypto.html#cryptorandombytessize-callback) per OS user and CLI identity. [RFC 2104 §3](https://www.rfc-editor.org/rfc/rfc2104.html#section-3) recommends random keys and periodic refresh without specifying an interval. aclx uses explicit rotation. Publish a new generation for new fingerprints while retaining earlier secrets for as long as any fingerprint depends on them. Keep each fingerprint with its secret generation, Fingerprint version and Input semantics version until the Operation is deleted.

Look up scoped keys independently of the secret. A lost generation leaves its comparisons [indeterminate](0028-input-compatibility-for-keyed-commands.md#what-the-evidence-permits). A new generation cannot make a previously used key appear new.

Remove [temporary snapshots](0028-input-compatibility-for-keyed-commands.md#keep-the-input-stable-within-a-run) at Run end. Track their owner even during preflight before an Operation exists. On subsequent use of recovery storage, clean up abandoned snapshots only after [confirmed process death](0027-operation-ownership-in-local-history.md#identify-the-original-process). Discovery and ordinary reads never scan for leftovers. Discard process identity evidence once ownership and related cleanup are both settled.

## Deletion and loss

History has no automatic expiry or quota eviction. Remote Key protection can expire while evidence remains useful. Deleting history leaves Artifacts and remote effects untouched.

Only the framework can administer its own history without creating an Operation. Recording each deletion as another Operation would make it impossible to clear history. This exception covers deleting Operations, clearing Tombstones and rotating the fingerprint secret. Serialize maintenance against competing changes, publish changes atomically and require Confirmation for destructive actions.

1. Warn about lost recovery options for `unknown` or `partial` work. Refuse deletion while an owner is alive or its Liveness is unknown. For a confirmed dead owner, recheck the exact observed owner in the deletion transaction to protect a concurrent successor.
2. Atomically replace the Operation and its Runs, evidence and recovery data with a [Tombstone](../../GLOSSARY.md#execution). Retain only what identifies the Operation ID and previously used scoped keys. Check Tombstones in the [same transaction as keyed lookup and creation](0027-operation-ownership-in-local-history.md#exclusion-follows-the-operation). A match blocks execution with `manual` guidance.
3. Keep Tombstones until an explicit request to clear all traces. Explain that this removes local protection against reuse. Deletion is logical. [SQLite page reuse](https://www.sqlite.org/pragma.html#pragma_secure_delete), the [WAL](https://www.sqlite.org/wal.html#the_wal_file), backups and storage media preclude a promise of secure erasure.

If a specific Operation is missing, refuse Resume and Reconciliation. Evidence of partial database loss invokes [HISTORY_UNAVAILABLE](0027-operation-ownership-in-local-history.md#missing-or-damaged-history). If every trace disappears, even an ordinary keyed command can start new work. Explain the resulting duplicate risk. Absence of history cannot prove absence of a remote effect.

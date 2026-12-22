# Operation history belongs to one OS user and CLI across Workspaces

Keep [Operation history](../../GLOSSARY.md#execution) in the CLI's user state directory. An agent may start a video upload outside a repository and resume work from another directory after losing the first Envelope. Storing history per project would hide that Operation, while a separate index of project histories would need to stay consistent as projects move or disappear.

Use the package identity as the basis for [CLI identity](../../GLOSSARY.md#names) and distinguish each CLI within a package that ships several. A binary name can collide across packages or change within one. Keeping both the name and version out of the identity preserves access to history across renames and upgrades.

## Consequences

- Changing the working directory, git root or `<BIN>_WORKSPACE` leaves the same history available. Artifacts and temporary files stay in their original [Workspace](0003-one-project-workspace-owned-by-core.md). A history entry can reference an Artifact without copying it.
- Listing history and inspecting stored status work offline without signing in or building the app's [Dependencies](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md). A fresh agent can use safe metadata to determine which account it needs before signing in.
- The default search covers the CLI's history for that OS user. The caller can narrow it by original directory, server, account and project where applicable. Finding an entry alone grants no authority to act on the affected system.

## Establishing the scope

Each `write` or `destructive` command must explicitly declare how to resolve its [Operation scope](../../GLOSSARY.md#execution) or declare that it has none. The command knows which parts of the validated input determine the target. Dependencies supply trusted identities that may be absent from the input. aclx records and compares the resulting scope. An implicit default would let an omitted declaration silently bypass the comparison.

Use stable identities for the actor and target wherever they matter. For example, an OpenID Connect relying party can identify the end user by the issuer and subject together ([OpenID Connect Core §5.7](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability)). Other protocols and local commands supply their own identities. Display names can help with discovery. Credentials stay out of the scope.

If a required scope cannot be resolved on the first Run, stop before [creating the Operation](0020-operation-identity-across-runs.md#when-identity-begins) or calling the execution handler. Without the original scope, a later Run could never establish that it was acting for the same actor on the same target.

## Acting on an Operation

aclx requires the current scope to match the recorded scope before retry, recovery or Reconciliation. A changed or unresolved required scope stops the attempt without a force override. A command that has no scope by design needs no such lookup. A matching scope still requires current authority to act, so a renewed credential for the same actor can work while revoked access must be respected.

For local history, aclx looks up an Idempotency key within the CLI identity, Operation scope and Command path. The same key in two scopes identifies independent Operations. The system applying the Effect determines where it enforces key uniqueness, so a local match alone cannot establish [retry safety](0020-operation-identity-across-runs.md#recognizing-the-same-intent).

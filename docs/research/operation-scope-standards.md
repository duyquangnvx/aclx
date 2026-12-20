# Operation scope and keyed retries

The proposed lookup by CLI, Operation scope, Command path and [Idempotency key](../../GLOSSARY.md#execution) can identify a caller’s earlier intent. Operation scope captures on whose behalf the command acts and which target it affects. A retry still needs current authority and evidence that repeating the request is safe.

## Who acts and where

- **OpenID Connect.** For a [validated ID Token](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation), [Core §5.7](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability) guarantees a stable end-user identifier only for the pair `(iss, sub)`. Email and username can change or be reassigned. [Pairwise subjects](https://openid.net/specs/openid-connect-core-1_0.html#PairwiseAlg) differ across sectors.
- **Service accounts and delegation.** In the [OAuth JWT access token profile](https://www.rfc-editor.org/rfc/rfc9068.html#section-2.2), `sub` should identify the client for a client credentials grant. In [OAuth token exchange](https://www.rfc-editor.org/rfc/rfc8693.html#section-4.1), the outermost `act` can identify a delegate distinct from the subject. These claims are for token consumers. [RFC 9068 §6](https://www.rfc-editor.org/rfc/rfc9068.html#section-6) forbids a CLI acting as an OAuth client from inspecting the access token.
- **Target.** [RFC 8707 §§2–3](https://www.rfc-editor.org/rfc/rfc8707.html#section-2) lets OAuth clients indicate the intended resource separately from requested permissions. It advises including any tenant-identifying URI component. An audience shared by multiple projects still leaves the app to identify the affected project.

## Who can act now

[RFC 6749 §7](https://www.rfc-editor.org/rfc/rfc6749.html#section-7) requires the resource server to validate the access token, expiry and scope. [OAuth security BCP, RFC 9700 §2.3](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.3) recommends restricting audience, resources and actions and calls for checking those restrictions on every request. [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html#validate-the-permissions-on-every-request) gives similar guidance beyond OAuth. A history match or [Confirmation](../adr/0002-execution-declares-business-effect-statically-and-confirm-not-risk.md) grants no permission.

**Local example without an identity provider.** [Skill installation](../adr/0011-a-skill-is-rendered-once-for-every-harness-and-installed-as-an-owned-copy.md) with `--project` can target a different git root in another Run with identical arguments. Compare the resolved destination. On POSIX, [the effective user ID](https://pubs.opengroup.org/onlinepubs/9799919799/functions/geteuid.html) identifies the process's effective user. Let the OS enforce permissions at the actual file operation. [Node.js](https://nodejs.org/api/fs.html#fspromisesaccesspath-mode) warns that a preliminary access check can race with a file change.

## When a key protects a retry

[RFC 9110 §9.2.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) defines HTTP idempotence by intended server effect. Clients should avoid automatically retrying non-idempotent methods unless they know the particular request is idempotent or can determine it never took effect.

The [Idempotency-Key proposal](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) was an active Internet-Draft on 2026-12-20. [Revision 09 §§2.2–2.5](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header-09#section-2.2) requires unique keys and forbids reusing one with a different payload. The resource can define uniqueness and expiry. Fingerprinting is optional. [§5](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header-09#section-5) recommends a composite server lookup and gives client-specific attributes as an example. The local lookup remains an aclx policy choice.

[Adyen's API](https://docs.adyen.com/development-resources/api-idempotency/) illustrates both directions of mismatch.

- **Different local entries, shared server key.** Adyen checks uniqueness per company account. Two actors or commands can collide. A credential with reduced privileges may still retrieve earlier responses using known keys.
- **One local entry, independent server requests.** Adyen does not check duplicates across regional endpoints. Switching regions can repeat the effect. Keys also expire 7–14 days after first submission.

## Implications for aclx policy

The app decides which identities matter. A command can omit scope by design. If a required identity is unavailable or has changed, stop before acting. For a matching scope and key, reject incompatible input even if the server skips fingerprinting.

A local miss cannot establish key freshness across CLIs or machines. Use a distinct key per independent intent across the service's actual namespace. Reuse the original key for the same request only where the service still guarantees duplicate protection. If coverage or expiry is uncertain, reconcile the outcome before risking another write.

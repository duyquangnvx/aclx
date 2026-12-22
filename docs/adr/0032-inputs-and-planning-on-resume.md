# Resume verifies the inputs each decision needs

A Video can already exist when its source file disappears. Rebuilding the original upload plan would prevent a safe Playlist insertion, while passing incomplete input to a Confirmation rule could silently disable it. Give each callback its declared, validated fields and preserve the [required Steps](0026-recovery-tracks-operation-steps.md#identify-the-required-steps-before-the-first-change) selected at the start.

## What each callback can use

For execution and Resume, the app declares the input fields for each conditional `confirm`, scope resolver, shared prerequisite check in `run` and explicit Step. Each receives the same typed selection on initial execution and continuation. A field can serve several checks. Declaring a use does not authorize storing or displaying the value. [Reconciliation](0037-inputs-for-reconciliation.md#declare-one-check-per-command) has its own selection and can also use new information from the caller.

At creation, cover these selections with [safe values or versioned comparison evidence](0030-retaining-recovery-evidence.md#preserve-evidence-before-a-reply-can-be-lost), including choices made by defaults. On Resume, validate retained values or validate supplied replacements and establish that they match the original choices. A fingerprint can verify a value but cannot supply it. Never fill a gap from today's defaults. Keep secrets out of history.

If a required fact is missing, changed or unverifiable, stop before calling the callback that needs it. A fact needed for Confirmation, scope or a common prerequisite blocks the whole attempt. A fact needed only by one Step blocks that Step and work that relies on it. This distinction also applies when a new CLI version needs a field the previous version did not preserve.

## Resume by Operation ID

1. After establishing access to the local record, [acquire ownership](0027-operation-ownership-in-local-history.md#acquire-and-release-ownership) and record the new Run before setup. A setup failure explains the failed attempt and [preserves earlier evidence](0023-run-status-and-operation-outcome.md#combining-evidence-across-runs).
2. For unfinished work, evaluate the current Confirmation rule before building Dependencies. A conditional rule is synchronous and sees only its selected input, even when the caller supplied `--yes`. For example, `self skills install` reads the original `force` choice. If true, require this Run's own `--yes`. A previous answer cannot satisfy a new Run. Missing Confirmation yields `CONFIRMATION_REQUIRED` and guidance to inspect progress.
3. Build fresh [Dependencies](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md) once if declared. The scope resolver receives its verified input, Dependencies when present and the Run's `signal`. Require [matching scope and current authority](0022-operation-history-is-local-to-a-user-and-cli.md#acting-on-an-operation). An explicit declaration of no scope skips only the resolver. If the Operation was already complete, skip Confirmation and return completion information after the access checks, without planning or executing.
4. For explicit Steps, use the stored set and call the shared handler. For an unfinished implicit Step, verify the entire original input and compute a fresh validated plan if declared before calling the ordinary handler. In either case enforce [retry safety](0029-retry-safety-and-recovery.md#evaluate-each-proposed-change) before dispatch.

## Where the plan belongs

On initial execution, validate the full input, check Confirmation, build Dependencies and resolve any required scope. Run the optional [plan and validate its result](0002-execution-declares-business-effect-statically-and-confirm-not-risk.md#consequences). For explicit Steps, the app's selector receives the full validated input, Dependencies when present, the Run's signal and the validated plan when declared. Record its selection with the Operation before execution. The shared `run` never receives that plan. Reusing a plan could carry stale permissions or targets into a later Run.

A repeated keyed command still requires normal Confirmation and [full Input compatibility](0028-input-compatibility-for-keyed-commands.md#compare-before-dispatch). Check for a matching Operation before planning new work. On a compatible match follow the same continuation rules, including the fixed Step set. If the atomic creation check finds that another Run won the race, discard any speculative plan and selection. Respect ownership and compare against the winner's evidence.

Only the original command offers `--dry-run` when it declares a plan. It skips Confirmation and stops at the validated plan without creating an Operation. Reject `--dry-run` on Resume before execution. A preview of a new command could describe different work.

## Check current conditions where they apply

For explicit Steps, the shared `run` receives [the Step queries and `step`](0026-recovery-tracks-operation-steps.md#one-declaration-for-several-targets), the Run's signal, any Dependencies and only the fields declared for common checks. Check those prerequisites before offering any change. For each eligible unfinished Step, `prepare` uses that Step's verified input, relevant evidence and verified results of earlier Steps to check current prerequisites before aclx records dispatch intent. The app must still enforce changeable conditions when performing the write. An implicit handler does this itself.

For example, a different Channel stops the whole upload. With a verified Video ID and the original Playlist ID, check current Video ownership and permission to insert into that Playlist. Losing only Playlist access leaves an independent thumbnail update possible. A missing thumbnail file likewise leaves an independent insertion possible. Neither needs the completed Video's source file.

The callback order and failure boundaries are aclx choices. [OWASP recommends checking permissions on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html#validate-the-permissions-on-every-request). For HTTP resources supporting conditional changes, [RFC 9110 §13.1.1](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) requires an origin server evaluating a false `If-Match` condition to withhold the change. A prior read alone cannot protect against a concurrent edit.

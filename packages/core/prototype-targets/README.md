# One skill, several targets

Throwaway prototype for [How does one Step declaration cover multiple targets?](https://github.com/duyquangnvx/issues/issues/936). Open [targets.html](targets.html) directly. The demo simulates one in-memory Operation. [install.ts](install.ts) and [upload.ts](upload.ts) exercise the proposed [TypeScript declarations](contract.ts) with `pnpm exec tsc -p packages/core/prototype-targets` from the worktree root. They illustrate the relevant parts of the app interface. They do not implement the framework.

## What to watch

- **Changed list** preserves both original copies and ignores the hypothetical extra harness. The app can change execution order. The Step ID still selects the same saved target, evidence and receipt.
- **Missing target** distinguishes an unavailable destination from a missing skill inside a verified destination. The former blocks that Step. The latter normally allows creation. Restore access and check the number of writes.
- **Confirmation** separates the original `force` input from this Run's `--yes`. A missing common prerequisite stops all work.
- **Lost reply** leaves the last Step uncertain. Only a verified owner and matching rendered revision establish this desired state. The check can confirm completion without reconstructing a receipt.
- **Duplicate** fails before creating an Operation. The full selection includes fixed and repeated Steps. Validate IDs across the whole selection before building an index.

## What the prototype assumes

The initial plan checks all destinations and carries safe references. Only the selector sees that plan. Each saved entry associates a declaration name and public Step ID with a validated, private target under the recovery data version. Never put a path or a secret in the ID. The app must choose unambiguous IDs and detect aliases to the same business target. The framework can detect repeated IDs. It cannot infer equivalent directories from arbitrary names.

Look up the original entry when executing a Step. Reject an unselected reference or a mismatched declaration. Never route from a changed caller-supplied target. Validate the stored target before use. Missing or unverifiable target evidence blocks the affected work. Check the original scope and current authority, source revision, directory binding and replacement rules before writing. The simulated installer assumes it can enforce those checks at the write. The demo exercises neither real filesystem races nor durable storage.

[ADR 0011](../../../docs/adr/0011-a-skill-is-rendered-once-for-every-harness-and-installed-as-an-owned-copy.md) describes the actual two harnesses. [The earlier authoring prototype](https://github.com/duyquangnvx/aclx/tree/9476ff4ae7cae4ca829b82023782d8681b23df48/packages/core/prototype-recovery) covers the wider command contract. This example limits the declarations to the fields used here. A simple issue creation still uses one implicit Step.

[RFC 8259 §4](https://www.rfc-editor.org/rfc/rfc8259.html#section-4) recommends unique names in JSON objects (SHOULD) and documents differing duplicate handling. [Section 5](https://www.rfc-editor.org/rfc/rfc8259.html#section-5) defines arrays. An array preserves duplicate candidates for validation if the selection crosses JSON. Rejecting duplicate Step IDs as an app defect and choosing the TypeScript interface are aclx design choices.

## Why two queries

Use `for (const ref of targets("copy")) await step(ref, callbacks)` to visit the saved copies, including completed ones. Each callback receives the validated target and only the input fields it needs. A completed copy supplies its saved recovery data without calling the installer.

Fixed names keep `if (required("playlist")) await step("playlist", callbacks)`. Separate queries prevent a subtle bug with an overloaded `required`. An empty array is truthy in a JavaScript condition. A list for every declaration would make the upload author extract a reference or loop even for a single optional Playlist.

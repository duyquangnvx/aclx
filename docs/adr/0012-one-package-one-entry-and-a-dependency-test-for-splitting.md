# The MVP is one package with one entry, split later only by a dependency test

The MVP publishes a single package, `@aclx/core`, with `zod` as a peer dependency and one root entry that holds the whole authoring API (`defineCli`, `run`, `defineCommand`, `defineGroup`, `fail`, `next`, `collection`, `page`, `t`, `content`). A module becomes a separate package if and only if it pulls in a dependency that a CLI not using it would otherwise have to install; everything else is a subpath or stays internal. The source split core into topical subpaths (`/schema`, `/errors`, `/output`, `/context`, `/docs`) and optional packages (`@aclx/skills`, `@aclx/workspace`), but none of those carries a dependency of its own, and each public entry is one more interface to keep stable.

## Considered Options

- Topical subpaths of core, as the source proposed: more imports for a developer to learn, with no dependency boundary to justify them.
- `@aclx/skills` as an optional package: every CLI ships a skill, so every CLI needs `self skills`; splitting it only adds an install step.
- Public direction-A pieces (argv binder, Envelope writer, error-to-exit mapping, skill renderer) in the MVP: no second caller needs them yet, and the MVP ships no plugin contract to shape them ([ADR 0019](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md)).

## Consequences

- Every package other than core (`@aclx/dev`, later extensions) takes `@aclx/core` as a peer dependency. Two copies of core break branded types such as `FileRef` (a `unique symbol` per copy) and Resource types recognised by schema identity, for the same reason `zod` is a peer ([ADR 0005](0005-schemas-are-zod-and-resource-types-resolve-after-a-pure-parse.md)).
- Skill management is internal to core, wired by `defineCli` under `self` and loaded lazily; the discovery fast path ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)) does not import it. The framework's own build must keep such dynamic imports as separate chunks.
- No Direction-A piece is a public subpath in the MVP ([ADR 0019](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md)); a later plugin contract may open them as `@aclx/core/<piece>`, and core's internal modules follow those pieces so that opening them needs no rewrite.
- Reserved places: tests run commands through the subpath `@aclx/core/testing` (no dependency of its own, [ADR 0014](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md)); the whole-CLI check `checkCli` is part of that subpath, and aclx ships no lint rules ([ADR 0017](0017-app-rules-are-enforced-by-types-and-the-test-harness-not-by-lint.md)), so `@aclx/dev` holds only post-MVP tooling with dependencies of its own. There is no `@aclx/workspace`: the Workspace belongs to core ([ADR 0003](0003-one-project-workspace-owned-by-core.md)).
- The HTTP client is the subpath `@aclx/core/http` ([ADR 0023](0023-the-http-client-is-a-subpath-that-returns-failures-as-values.md)): it brings no dependency, so the test above makes it no package. It is an entry of its own so that a CLI that calls no service never loads it.
- The root exports only caller-facing types (such as the input, output and Envelope types of a command, `FileRef`, `ErrorCode`); the conditional and mapped types that compute them stay internal, so they can change without a breaking release.
- Type tests import `@aclx/core` by its package name and run against the built package, so a fault in the emitted `.d.ts` or the `exports` map fails them.
- The package is ESM-only with a `types` condition in its `exports` map, requires `engines.node ^24.16.0 || >=26.1.0`, and needs a `moduleResolution` of `node16`, `nodenext` or `bundler` in the app. No dual CommonJS build, which would recreate the two-copies hazard.
- The Node floor is the Node 24 line: it has unflagged `require()` of ESM, so CommonJS apps can load core, and `crypto.randomUUIDv7` for `runId`. Node 22.12 was the first release with unflagged `require()` of ESM, but Node 22 reaches end of life on 2027-04-30, around when aclx would ship, and Node 25 lacks `randomUUIDv7`.

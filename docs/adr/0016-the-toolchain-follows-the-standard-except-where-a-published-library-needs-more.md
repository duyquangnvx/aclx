# The toolchain follows the standard except where a published library needs more

aclx is built, checked and released with the user's TypeScript standard (the `agent-environment` skill's `assets/typescript/`, the package `@duyquangnvx/repo-check` and the release standard): pnpm with a release-age delay, oxlint type-aware, oxfmt, Vitest, knip, lefthook, one `pnpm check` gate, and releases through the reusable workflows of `duyquangnvx/workflows@v1` (Changesets, npm Trusted Publishing with provenance, an Environment `release`). That standard is written for apps run by their own developer; aclx is a library whose emitted types are read by other people's compilers, whose promises cover a Node floor and Windows, and whose fast path must not load the skill module ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md), [ADR 0012](0012-one-package-one-entry-and-a-dependency-test-for-splitting.md), [ADR 0015](0015-core-takes-one-runtime-dependency-and-writes-the-rest.md)). Where the standard does not check those promises, aclx adds its own checks.

## Considered Options

- tsdown to build: fewer files, but its `.d.ts` emit through tsgo is experimental and bundling can pull a lazy chunk onto the fast path; `tsc` 7 emits one `.js` and one `.d.ts` per module, so every dynamic import stays its own file.
- `node:test` instead of Vitest: no dependency, but the standard's gate reads Vitest's report, and Vitest 5 runs on the floor.
- Biome for lint and format: one binary, but weaker type-aware rules; typescript-eslint stops at TS 6.0.
- Only TS 7 for apps: simpler, but the [ADR 0013](0013-next-names-its-target-by-command-path-and-types-it-through-the-input-export.md) and [ADR 0014](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md) prototypes already pass on 5.9.3, and many apps will still be on 5.x or 6.x.
- Hand-written release workflow (one `changesets/action` job): would lose the separation that keeps the publish identity away from lifecycle scripts, rerun-safe publishing and tag repair, with no aclx need that the reusable workflows block.
- Only Linux on pull requests, as the standard says: a Windows fault (rename and retry in atomic writes, replacing a skill directory) would surface only at release.

## Consequences

- A pnpm workspace: `packages/core` (`@aclx/core`) and a private `type-tests` package that depends on it through `workspace:`, so type tests resolve the built package by name through its `exports`. The root `build` script builds core, since the reusable workflows call only that script; the package's `repository` is an object with `directory`.
- Apps are supported on TypeScript `>=5.9`; TSTyche type-tests the built package on 5.9, 6.0 and 7.1.
- A test runs the built CLI's `--context` and reads the modules Node actually loaded: no skill module, no `yaml`, no command and no Dependencies module. Which modules may import `yaml` is checked by `eslint-plugin-boundaries` under oxlint `jsPlugins`, which finds the Module an import reaches through the `import/resolver` setting of `@duyquangnvx/repo-check`; without a resolver it misreports silently, and oxlint JS plugins are alpha, so a canary imports `yaml` from outside the skill module under a disable comment, and the lint turns red once that comment is unused.
- Only the Host adapter touches `process` (argv, env, streams, exit code), which aclx's own `no-process` rule checks in place of the standard's rules on `process`, since those send the reader to an `env` Module; `process.exit` is never called.
- Every pull request runs the gate, TSTyche and `check-package` on Linux with Node `24.16.0`, and the tests on Windows with the latest Node 26; a developer's macOS machine covers the rest. The Version PR runs Linux, Windows and macOS on the floor and the latest Node, and these checks are required, so a release cannot merge without them. `workflow_dispatch` runs the same matrix on demand.
- GitHub Actions bills no minutes for standard runners on public repos, so this matrix costs only wall time.

# Core takes one runtime dependency, `yaml`, and writes the rest itself

Every dependency of `@aclx/core` is installed into every CLI built on aclx, and those CLIs run inside agents with shell access, some of them without a person approving the call (a skill's `` !`<bin> --context` `` line). A library therefore enters core only when it meets all four: it behaves exactly as the ADRs require, has no dependencies of its own, supports ESM and the Node floor ([ADR 0012](0012-one-package-one-entry-and-a-dependency-test-for-splitting.md)), and is not imported on the discovery fast path ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)). The only need that meets them and has no realistic in-house path is parsing SKILL.md frontmatter, so core depends on `yaml` and implements argv tokenising, kebab-casing, media types, atomic writes and root lookups itself.

## Considered Options

- Small zero-dependency libraries for every need (uuidv7, mrmime, scule, find-up): less code to maintain, but each is one more package every CLI installs and one more `engines` range that can rise above the floor, as `write-file-atomic` 8 already did (`^22.22.2`).
- `util.parseArgs` or an argv library: strict `parseArgs` rejects a dash-led value, and every candidate bundles `-ab` or lets the last value win, against [ADR 0006](0006-each-field-has-one-argv-form-and-sources-never-override.md); `tokens: true` in non-strict mode would leave duplicate, unknown-flag and bundle checks to aclx anyway.
- `js-yaml` or a YAML subset: `js-yaml` drops comments when frontmatter is written back, and a subset would reject frontmatter a developer wrote by hand.
- `file-type` for media types: ten packages to recognise a handful of image formats.
- A logger (pino, LogTape): every output channel is already owned, stdout and stderr by the Envelope ([ADR 0001](0001-success-on-stdout-failure-envelope-on-stderr.md)) and diagnostics by `meta.warnings` ([ADR 0013](0013-next-names-its-target-by-command-path-and-types-it-through-the-input-export.md)).

## Consequences

- `yaml` is a regular dependency pinned to an exact version, so the release-age delay aclx's own installs apply also covers the CLIs that install core; a fix in `yaml` reaches them through an aclx release. Only the skill module imports it, dynamically; [ADR 0016](0016-the-toolchain-follows-the-standard-except-where-a-published-library-needs-more.md) says what checks that.
- `runId` is `crypto.randomUUIDv7()`, drawn through the Host ([ADR 0014](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md)).
- One upward walk finds both the nearest `package.json` ([ADR 0010](0010-shipped-resources-are-declared-on-the-cli-and-read-at-runtime.md)) and the git root ([ADR 0003](0003-one-project-workspace-owned-by-core.md)), accepting a `.git` file as well as a directory; git is never spawned and `GIT_DIR` is ignored, `<BIN>_WORKSPACE` being the override. `module.findPackageJSON` is not used while it is Stability 1.1.
- Media types depend on the direction. For input, `t.image` reads the leading bytes and accepts PNG, JPEG, GIF and WebP, failing with an input error otherwise, and a `t.file` Source takes its media type from a short extension table, else `application/octet-stream`. For output, an Artifact's media type is the one declared, else `application/octet-stream`, and its file extension follows from that media type, never the reverse. More formats can be added without breaking the contract.
- Windows is supported: an atomic write goes to the Run's directory under `.<bin>/tmp/`, is `fsync`ed and renamed, retries a bounded number of times on `EPERM`, `EACCES` and `EBUSY`, and removes its temporary file on failure. A skill directory is replaced by moving the old one aside first.
- Core has no logger; a framework diagnostic goes to `meta.warnings`, and the app's own code gets only `warn(message)` into the same list ([ADR 0019](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md)).
- Node APIs above the floor are refused by type-checking against `@types/node` pinned to the floor's version, and the tests also run on that Node version.

# Shipped resources are declared on the CLI and read at runtime, with no manifest

A CLI declares its Shipped resources (`docs`, `changelog`, and the skills whose shape [another decision](https://github.com/duyquangnvx/issues/issues/815) settles) in `defineCli`, falling back to conventions (`docs/`, `CHANGELOG.md`), and the framework resolves them at runtime against the package root: the directory of the nearest `package.json` above the real path of the executable's entry file. There is no build step of the framework's own and no generated manifest; a developer builds with any TypeScript tool. The source normalised every declaration into `dist/aclx.manifest.json` so that `--context` and `--help` would not import the app, but the discovery fast path ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)) already does that once commands load lazily, and a manifest is one more file that can drift from its source and must ship.

## Considered Options

- A static manifest emitted by `@aclx/dev build`: metadata without running code, and `--help` could skip imports, at the cost of a mandatory build step and a second source for every fact.
- A key in `package.json` or an `aclx.config.ts`: readable without executing the CLI, but a second place beside `defineCli`, which already holds the `--context` extension.
- Paths based in `dist/`: matches the source's layout, but forces every build to copy docs and changelog.

## Consequences

- Commands are declared as lazy loaders (`() => import('./commands/create.js')`), and the entry module imports no handler: `--context` loads no command, a leaf's `--help`/`--schema` loads only that command, and a group's `--help` loads its children to list their descriptions.
- Every group is `defineGroup({ description, commands })`, declared eagerly in the entry module; only leaves are lazy, and a plain object is not a group. A group's own description therefore needs no import.
- The Dependencies factory is a lazy loader as well ([ADR 0019](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md)), so the entry module imports none of the app's clients either.
- Paths are relative to the package root, typed as `` `./${string}` ``; `false` turns a resource off. A missing conventional resource is `null`; a missing declared one is `null` plus a warning in `meta.warnings` naming the expected path, and `--context` still exits 0.
- `version` is read from `package.json` at runtime; `name` is declared in `defineCli`, since a package may ship several bins and `argv[1]` is unreliable under npx and Windows shims.
- Single-file executables (Bun `--compile`, Node SEA) have no package root and are not supported.
- Precomputed metadata for `--help`/`--schema` can be added later as a cache without changing this contract.

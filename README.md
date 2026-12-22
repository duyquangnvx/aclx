# aclx

An agent-first TypeScript CLI framework. A CLI built on `@aclx/core` writes one JSON Envelope to stdout, fails from a closed catalog of Error codes, and describes itself to agents through `--help`, `--schema` and `--context`. [GLOSSARY.md](GLOSSARY.md) defines the terms and [docs/adr/](docs/adr/) records the decisions.

## Packages

- [`packages/core`](packages/core): `@aclx/core`, ESM-only, for Node `^24.16.0 || >=26.1.0` and TypeScript `>=5.9`, with `zod` 4 as a peer dependency.
- [`packages/type-tests`](packages/type-tests): private type tests of the built package.

## Develop

Needs Node 24.16 or later and pnpm (the version in `package.json`'s `packageManager`).

```sh
pnpm install   # also installs the git hooks
pnpm check     # the merge gate, which CI runs on every pull request
pnpm build     # builds packages/core/dist
```

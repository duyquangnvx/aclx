# aclx

An agent-first TypeScript CLI framework. A CLI built on `@aclx/core` writes one JSON Envelope to stdout, fails from a closed catalog of Error codes, and describes itself to agents through `--help`, `--schema` and `--context`. [GLOSSARY-MAP.md](GLOSSARY-MAP.md) lists the glossaries that define the terms, and [docs/adr/](docs/adr/) records the decisions.

## Packages

- [`packages/core`](packages/core): `@aclx/core`, ESM-only, for Node `^24.16.0 || >=26.1.0` and TypeScript `>=5.9`, with `zod` `^4.5.0` as a peer dependency. [Its README](packages/core/README.md) and [`docs/`](packages/core/docs) ship in the package, for a reader who has nothing else.
- [`packages/type-tests`](packages/type-tests): private type tests of the built package, and the check of its docs: every TypeScript sample compiles, and every link leads to a file of the package.
- [`showcase/podyard`](showcase/podyard): the private CLI of the [Showcase](GLOSSARY.md#packages), which manages podcast Shows and their Episodes.
- [`showcase/podcast-service`](showcase/podcast-service): the private server `podyard` talks to, with podcast Shows and Episodes kept in memory.
- [`showcase/authoring-trial`](showcase/authoring-trial): a private kit that has an agent write a CLI from the packed `@aclx/core` alone, or add a sign-in to one, and judges the result.

## Develop

Needs Node 24.16 or later and pnpm (the version in `package.json`'s `packageManager`).

```sh
pnpm install   # also installs the git hooks
pnpm check     # the merge gate, which CI runs on every pull request
pnpm build     # builds @aclx/core and podyard, each into its dist/
pnpm podcast-service   # starts the server that podyard talks to
```

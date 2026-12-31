# Agent instructions

aclx is an agent-first TypeScript CLI framework: developers build CLIs with `@aclx/core`, and agents call those CLIs. Nobody outside uses it yet, so change code directly and break what has to break, without flags, shims or compatibility code. Add a name, field or format when something uses it, not before.

## Direction

- aclx defines the contract and every CLI conforms. An existing CLI or another framework shows a need, never the design that meets it.
- Ground each contract decision in a published standard and cite the provision, else in a pattern that widely used CLIs share, else in evidence of agents at work. Label it normative, guidance, draft or aclx choice. A pattern that needs a person at the terminal does not count.
- The [roadmap](https://github.com/duyquangnvx/issues/issues/1070) orders the work: one map at a time, specified and implemented before the next. What a map or spec leaves out goes there first, with what is known about it.
- A direction is done when the [Showcase](GLOSSARY.md#packages) runs it, failures included, and its ADR lands with it. When a Showcase command is hard to write, change the contract.
- Open a seam out of `@aclx/core` only for something that has to plug in from outside and that a declaration on `defineCli` cannot carry.

## Work

- The README and docs in `packages/core` ship to developers who have nothing else: change them with the behaviour they describe. An agent reads nearly all of them before it writes, so state each fact once and leave out what the types, `checkCli` or a failure say ([ADR 0026](docs/adr/0026-the-docs-ship-in-the-package-and-an-apps-agents-md-points-to-them.md)).
- Terms are in the glossaries of [GLOSSARY-MAP.md](GLOSSARY-MAP.md) and decisions in `docs/adr/`; [docs/agents/domain.md](docs/agents/domain.md) says how to use them. Code follows [CODING_STANDARDS.md](CODING_STANDARDS.md).
- Autonomy A: the user approves the spec and every merge.

## Verify

- `pnpm check:fast` while you work and `pnpm test <file>` for one test file. `pnpm check` is the merge gate: CI runs it on every pull request, so run it locally only to reproduce a red pipeline. Both run every step: the exit code is the verdict, and each failed step ends on its own `[ELIFECYCLE]` line. `changeset:check` sees a new Changeset only after `git add`.
- `pnpm fix` formats and applies the safe lint fixes. A bare `oxlint --fix` deletes every comment that the lint refuses, which is any but JSDoc, a license header and one that a tool reads. A comment that a dependency or platform forces goes under `// oxlint-disable-next-line no-comments/disallowComments -- <reason>`.
- A new policy, or an override that turns a rule on for some folders, in `oxlint.config.ts` gets a file in `lint/canary/` that breaks it.
- To try the Showcase, run `pnpm podcast-service > <file>` in the background. Its last line holds the `url` and `token` for `PODYARD_URL=<url> PODYARD_TOKEN=<token> node showcase/podyard/dist/bin.js show list`, after `pnpm build`. Stop it when done.

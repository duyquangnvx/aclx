# Agent instructions

aclx is an agent-first TypeScript CLI framework: developers build CLIs with `@aclx/core`, and agents call those CLIs. The MVP spec is [duyquangnvx/issues#857](https://github.com/duyquangnvx/issues/issues/857).

## Direction

- aclx defines the contract and every CLI built on it conforms. An existing CLI is a test case for the contract, never a reason to bend it. Another framework, `agentcli` included, is a reference: a decision that matches one still needs its own argument here. What they do shows a need, never the design that meets it.
- Ground each contract decision in published technical standards, and cite the provision. Where none applies, follow the pattern that widely used CLIs share, and cite their documentation. A pattern that needs a person at the terminal, such as a prompt, does not count. Where CLIs disagree or no pattern exists, decide from evidence of agents at work: an evaluation, or an issue filed after an agent met the problem on a CLI built on aclx. Label each decision as normative, guidance, draft or aclx choice.
- Order the roadmap by dependency within the contract: a direction starts once the directions its contract builds on are settled. One map is worked at a time, and it is specified and implemented before the next opens, unless it pauses for evidence another direction supplies. The order and its reasons are in the [roadmap](https://github.com/duyquangnvx/issues/issues/1070).
- Before a map or spec rules something out of scope or drops an open question, move what is known about it to the roadmap, under the direction that will settle it: the question, known facts and conflicts, candidates and the source. An idea with nothing known beyond its name stays one line.
- A direction is done when the [Showcase](GLOSSARY.md#packages) runs it, failure cases included. A Showcase command that is hard to write is a reason to revisit the contract, never to give the Showcase a shortcut.
- An ADR lands on `main` with the direction that implements it, so the docs never describe behaviour the package lacks. Until then its map links to it.
- Keep seams internal to `@aclx/core`. Open one to the outside only when something outside core has to plug into it and a declaration on `defineCli` cannot carry it.

## Project status

Greenfield: the repo and the npm package are public, but nobody outside uses them and there is no plan to support anyone who does. Change code directly. Breaking changes are welcome; no feature flags, shims, or backward compatibility.

Design for what the current direction needs. Add a name, field or format when a direction uses it, and leave "adding it later would break callers" out of the reasoning.

## Commands

- `pnpm check`: the merge gate, which CI runs on every pull request on a clean Linux install with Node 24.16.0, so run it locally only to reproduce a red pipeline. It runs format check, build, typecheck, lint, knip, Vitest, and TSTyche on TypeScript 5.9, 6.0 and 7.1 against the built package. Its last line is the verdict, `RESULT: PASS` or `RESULT: FAIL (<failed checks>)`; it must pass before a merge.
- `pnpm check:fast`: build, typecheck and lint, which the Stop hook runs when an agent finishes with changes. The build comes first because `packages/type-tests` and `showcase/podyard` read the types of `@aclx/core` from `packages/core/dist/`.
- Both wait for the machine lock where `~/.agents/home` is installed.
- `pnpm test <file>`: run one test file. The tests of `showcase/podyard` run against `packages/core/dist/` and `showcase/podyard/dist/`, so run `pnpm build` first.
- `pnpm test --changed`: run only the tests affected by uncommitted changes.
- `pnpm typetest`: build `@aclx/core`, then run the type tests in `packages/type-tests/` on every supported TypeScript.

## Coding standards

Follow [CODING_STANDARDS.md](CODING_STANDARDS.md).

The README and docs in `packages/core` ship in the package: change them together with the behaviour they describe. `pnpm typetest` checks their samples and links.

A file in `lint/canary/` that carries a disable comment breaks that rule on purpose. When the lint calls the comment unused, the rule has gone silent: bring the rule back and leave the comment.

## Releases

Each user-visible change to `@aclx/core` comes with a Changeset (`pnpm changeset`); a breaking one says how to upgrade. Follow the [Conventions](https://github.com/duyquangnvx/workflows#conventions).

## Autonomy

A: The user approves the spec and every merge.

## Agent skills

### Domain docs

Two contexts, aclx and the Showcase, listed in `GLOSSARY-MAP.md` with the `GLOSSARY.md` of each. ADRs for both are in `docs/adr/`. See `docs/agents/domain.md`.

## Verify

- `pnpm build`: emits `packages/core/dist/`, one `.js` and one `.d.ts` per source module, then `showcase/podyard/dist/`.
- `pnpm typetest`: the built package's types as an app on TypeScript 5.9, 6.0 and 7.1 sees them.
- Showcase: run `pnpm podcast-service > <file>` in the background. Its last line is JSON with the `url` of a fresh service and the `token` of its account. After `pnpm build`, call the CLI with both: `PODYARD_URL=<url> PODYARD_TOKEN=<token> node showcase/podyard/dist/bin.js show list`. Stop the service when done. For faults and sign-ins, see [its README](showcase/podcast-service/README.md).
- Pack smoke test: `pnpm build && pnpm --filter @aclx/core pack --pack-destination <dir>`, then install the tarball into a fresh project in `<dir>` and import `@aclx/core` from it.
- `bash <(gh api 'repos/duyquangnvx/workflows/contents/scripts/setup-consumer.sh?ref=v1' -H 'Accept: application/vnd.github.raw')`: reports which release setup steps on GitHub and npm are still missing; read-only without `--apply`.

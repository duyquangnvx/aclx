# Is the name `acli` free to use?

Checked 2026-12-18 against the npm registry, Homebrew, winget-pkgs, PyPI, crates.io and Atlassian's own distribution. Question: [duyquangnvx/issues#802](https://github.com/duyquangnvx/issues/issues/802).

## Verdict

No. Every surface we would ship on is taken:

| Surface | Status | Owner |
| --- | --- | --- |
| Binary `acli` | Taken | Atlassian's official CLI, installed as `acli` on macOS, Linux and Windows |
| npm `acli` (unscoped) | Taken | Third-party package "A CLI for arts and others", ships a bin named `acli` |
| npm scope `@acli` | Claimed | The scope exists with no public packages, so we cannot publish `@acli/*` |
| PyPI `acli`, crates.io `acli` | Taken | Unrelated projects |

Rename. The best free candidates are `aclx` and `tacli` (see [Alternatives](#alternatives)).

## Atlassian CLI owns the `acli` binary

- Atlassian publishes "Atlassian CLI" with the binary `acli`. Its Homebrew tap [`atlassian/homebrew-acli`](https://github.com/atlassian/homebrew-acli) installs `bin.install "acli"` from `acli.atlassian.com`, version `1.3.43-stable`, last pushed 2026-12-17 ([Formula/acli.rb](https://github.com/atlassian/homebrew-acli/blob/main/Formula/acli.rb)).
- On Windows, winget package [`Atlassian.AtlassianCLI`](https://github.com/microsoft/winget-pkgs/tree/master/manifests/a/Atlassian/AtlassianCLI) declares `Commands: - acli`, released 2026-12-17.
- Docs: [developer.atlassian.com/cloud/acli](https://developer.atlassian.com/cloud/acli/guides/introduction/).
- Atlassian now recommends its newer Teamwork Graph CLI (`twg`), which it says is "built for AI agents". It says Atlassian CLI "remains supported for now, but will be deprecated in the future" with no date ([formula caveats](https://github.com/atlassian/homebrew-acli/blob/main/Formula/acli.rb); [intro page](https://developer.atlassian.com/cloud/acli/guides/introduction/)). The collision stays live for the foreseeable future.

Why this matters: an agent-first CLI framework will run on developer machines that often have Atlassian's `acli` on `PATH`. The two binaries would shadow each other. Agents and search engines asked about "acli" would also find Atlassian's docs.

Homebrew core has no `acli` formula or cask ([formula API](https://formulae.brew.sh/api/formula/acli.json) and [cask API](https://formulae.brew.sh/api/cask/acli.json) both return 404). The collision is the Atlassian tap and winget, not homebrew-core.

## npm

- Unscoped [`acli`](https://www.npmjs.com/package/acli): version 1.1.2, created 2016-11-13, last published 2022-11-25. Its `bin` is `{ acli: 'acli.js' }`, so installing it globally also puts an `acli` on `PATH` (`npm view acli`).
- Scope `@acli`: `npm view @acli/core` and `npm view @acli/cli` return 404. However, `GET https://registry.npmjs.org/-/org/acli/package` returns `200 {}`, which means the scope is registered to a user or org that has no public packages. An unclaimed scope returns `404 {"error":"Scope not found"}` on the same endpoint (compare `aclx` below). Only the scope's owner can publish under it, so `@acli/*` is unavailable unless they transfer it.

## Alternatives

Each candidate was checked on the same surfaces. "Free" means: npm unscoped `npm view <name>` returns 404, `/-/org/<name>/package` returns 404 "Scope not found", Homebrew formula and cask APIs return 404, a GitHub code search of `microsoft/winget-pkgs` has 0 hits, and PyPI and crates.io return 404.

| Name | npm unscoped | npm scope | Homebrew | winget | PyPI | crates.io | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `aclx` | free | free | free | free | free | free | Closest to `acli`; reads as "acli, extended". No notable GitHub project |
| `tacli` | free | free | free | free | free | free | "TypeScript agent CLI". No notable GitHub project |
| `aclik` | free | free | free | free | free | free | Few GitHub hits, but awkward to say |
| `acly` | free | free | free | free | free | free | `Acly` is a well-known GitHub user (krita-ai-diffusion, 11k stars): confusion risk |
| `agentcl` | free | free | free | free | free | free | Reads like "agent cloud", and `agentcloud` is a 692-star GitHub repo |

Rejected, because something is taken: `agcli`, `clia`, `clix`, `tacl`, `clagent` (unscoped npm taken); `agentcli`, `aicli`, `axcli` (npm scope claimed; `axcli` is also on PyPI and is a "macOS Accessibility API CLI tool, for Agents", [andelf/axcli](https://github.com/andelf/axcli)).

## Recommendation

Ship as `aclx`: binary `aclx`, packages `@aclx/*`, and also publish a placeholder for the unscoped `aclx`. It keeps the `acli` sound and is free on every surface checked. `tacli` is the runner-up if a name that says "TypeScript" is preferred.

Both checks are a snapshot: claim the npm scope (`npm org create aclx`) and the unscoped name as soon as the name is chosen. Trademark search was out of scope.

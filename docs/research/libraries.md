# Which libraries could aclx use, and what does each cost?

Research for [duyquangnvx/issues#824](https://github.com/duyquangnvx/issues/issues/824). Checked 2026-12-18. Facts only: the choice belongs to the tickets this one blocks ([#825](https://github.com/duyquangnvx/issues/issues/825), [#826](https://github.com/duyquangnvx/issues/issues/826)).

Constraints each need is held against: ESM-only, Node `>=22.12`, Zod 4 as a peer ([ADR 0005](../adr/0005-schemas-are-zod-and-resource-types-resolve-after-a-pure-parse.md)), the discovery fast path starts cold before the app ([ADR 0004](../adr/0004-discovery-runs-before-the-app-and-context-never-fails.md)), and every dependency of core is installed by every CLI built on aclx. ADRs 0012 and 0013 named in the brief do not exist in this repo yet (`docs/adr/` ends at 0011), so they were not read.

## Method

- **Registry facts** (version, licence, `type`, `engines`, `dependencies`, `exports`, release date of `latest`, unpacked size, weekly downloads) come from `https://registry.npmjs.org/<pkg>` and `https://api.npmjs.org/downloads/point/last-week/<pkg>`, fetched 2026-12-18.
- **Installed cost** is measured: each package installed alone with `npm i --ignore-scripts` into an empty `"type": "module"` project; "pkgs" is `npm ls --all --parseable` minus the root (the package itself counts as 1), "disk" is `du -sk node_modules` on macOS (APFS blocks, so it overstates small files).
- **Import time** is the median of 5 runs of `performance.now()` around `await import(pkg)` in a fresh Node 24.21.0 process on an Apple Silicon Mac. It includes loading any `node:` built-ins the package pulls in (for scale: `node:util` + `node:crypto` alone take 3.7 ms), and is a rough single-machine signal, not a benchmark.
- **Behaviour** of argv parsers and kebab-casers was probed with scripts on Node 22.16.0 and 24.21.0 (22.12 itself was not installed; [ADR 0006](../adr/0006-each-field-has-one-argv-form-and-sources-never-override.md) rules were the probe cases).
- **Toolchain** facts were checked by building a two-file probe package (an entry with a lazy `() => import('./commands/create.js')`, `exports` with a `types` condition) with tsdown 0.23.10 and TypeScript 7.1.2 `tsc`, then running attw, publint and TSTyche 8.0.0 against it.

Anything not confirmed this way is marked **unconfirmed**.

## Summary

| Need | Built-in on Node 22.12 | Library candidates (cost) | In-house size, rough |
| - | - | - | - |
| Argv tokenising | `util.parseArgs` (stable since 20.0.0), but strict mode rejects a dash-led value | mri, cac, yargs-parser, arg, commander, citty: all 1 package, 32–236 KB | tokenizer for ADR 0006/0007 rules: ~150–250 lines |
| Run id | `crypto.randomUUIDv7` only from 24.16.0 / 26.1.0, so **not** on 22.x | uuidv7, ulid, uuid: 1 package each, 0 deps | UUIDv7 over `crypto.getRandomValues`: ~15–25 lines |
| Atomic write | `fs.writeFile` + `fs.rename` | write-file-atomic (needs Node `^22.22.2`), atomically (4 pkgs) | ~20–40 lines (more for Windows retries) |
| Git root, nearest `package.json` | `module.findPackageJSON` only from 22.14.0 and Stability 1.1 | find-up (6 pkgs), package-up (2), empathic (1) | upward walk: ~15–25 lines each |
| Media type | none (`util.MIMEType` only parses a type string) | file-type (10 pkgs, sniffs bytes), mime, mrmime, mime-types (extension tables), magic-bytes.js | magic-byte table for a handful of image types: ~30–60 lines |
| SKILL.md frontmatter | none (no YAML in Node) | yaml (1 pkg, 0 deps), js-yaml (2), gray-matter (10, last release 2021), front-matter (5, 2020) | fence split ~10 lines; a YAML parser is not realistic in-house |
| Hashing | `crypto.createHash` (all versions), `crypto.hash` (stable from 24.13.1 / 25.5.0) | none needed | ~10 lines |
| Kebab-casing | none | change-case, scule: 1 package, ~50 KB | 1 regex handles `dueDate`, misses acronym runs (`htmlURLPath`) |
| Other ADR needs | `fs.cp` (stable 22.3.0), `fs.realpath`, `os.homedir`, `z.toJSONSchema` (Zod) | none needed | n/a |

| Toolchain need | Main candidates | Facts that bear on the constraints |
| - | - | - |
| Package manager, workspaces | pnpm 12, npm 12, Yarn 4, Bun 1.4 | all support workspaces; Corepack is not shipped with Node from v25 |
| Build | `tsc` (TypeScript 7), tsdown, tsup, pkgroll, unbuild | tsdown and `tsc` keep the lazy command as its own file and emit `.d.ts` with TS 7.1; tsup is marked unmaintained |
| Test runner | `node:test`, Vitest 5 | Node strips types by default from 22.18.0, not on 22.12 |
| Type tests on the built package | TSTyche 8, Vitest `--typecheck` + expect-type, tsd, attw, publint | TSTyche 8 supports TS `>=5.4 <7.0 \|\| >=7.1` and needs Node `>=24`; tsd bundles TS 5.9 |
| Lint, format | ESLint 10 + typescript-eslint, oxlint + oxfmt, Biome 2, Prettier | typescript-eslint supports TS `<6.1.0` only |
| Release, versioning | Changesets, release-please, semantic-release, release-it, bumpp | Changesets 3 requires Node `^22.11 \|\| ^24 \|\| >=26` |

The rest of this note gives the detail and sources for each row.

## Runtime needs

### Argv tokenising

**Rules it must meet** ([ADR 0006](../adr/0006-each-field-has-one-argv-form-and-sources-never-override.md), [ADR 0007](../adr/0007-framework-flags-share-the-namespace-through-a-closed-reserved-list.md)): a value-taking flag always consumes the next token even when it starts with `-`; `--flag=value` and `--` always work; aliases are single letters and never bundle; a single-value flag given twice is an error, not last-wins; `--no-` is reserved; framework flags are accepted at any position before `--`.

| Package | Version, released | Licence | Module format | Deps / installed pkgs | Disk | Import | Weekly downloads |
| - | - | - | - | - | - | - | - |
| `util.parseArgs` | Node built-in | MIT | ESM | 0 | 0 | (in `node:util`) | n/a |
| mri | 1.2.0, 2021-09-12 | MIT | CJS (no `exports`) | 0 / 1 | 32 KB | 2.4 ms | 42 M |
| cac | 7.1.1, 2026-11-20 | MIT | ESM-only, `engines >=20.19.0` | 0 / 1 | 56 KB | 1.5 ms | 76 M |
| yargs-parser | 22.0.1, 2026-12-15 | ISC | ESM, `engines ^20.19.0 \|\| ^22.12.0 \|\| >=23` | 0 / 1 | 128 KB | 12.0 ms | 424 M |
| arg | 5.0.2, 2022-06-05 | MIT | CJS | 0 / 1 | 32 KB | 1.2 ms | 145 M |
| commander | 15.1.0, 2026-11-07 | MIT | ESM, `engines >=22.12.0` | 0 / 1 | 236 KB | 10.0 ms | 883 M |
| citty | 0.2.2, 2026-04-01 | MIT | ESM | 0 / 1 | 56 KB | 4.2 ms | 51 M |

Source for every row: the npm registry documents linked in [Method](#method). sade (1.8.1, 2022, depends on mri) and minimist (1.2.8, 2023) were also listed; both are CJS with no recent release.

**`util.parseArgs` behaviour** (Node docs: [util.md, `util.parseArgs`](https://github.com/nodejs/node/blob/main/doc/api/util.md#utilparseargsconfig); added v18.3.0, not experimental since v20.0.0, `allowNegative` since v22.4.0, `tokens` since v18.7.0). Probed on 22.16.0 and 24.21.0, same results on both:

| Input (option `name` is a string, `a`, `b`, `dry` booleans) | `strict: true` (default) | `strict: false` |
| - | - | - |
| `--name -x` | throws `ERR_PARSE_ARGS_INVALID_OPTION_VALUE` "argument is ambiguous" | `name: '-x'` |
| `--name --dry` | throws, same | `name: '--dry'` |
| `-ab` | `a: true, b: true` (bundles) | same |
| `--name one --name two` | `name: 'two'` (last wins, documented for `multiple: false`) | same |
| `--no-dry` with `allowNegative` | `dry: false` | same |
| `--unknown` | throws `ERR_PARSE_ARGS_UNKNOWN_OPTION` | `unknown: true` |
| `-nvalue` | `name: 'value'` | same |
| `--`, `--name=v` | work | work |

So `parseArgs` in strict mode contradicts ADR 0006's "consumes the next token even one starting with `-`", and in both modes it bundles short options and lets the last value win. With `tokens: true` it returns every token with its index, which the docs present as the hook for "adding additional checks"; duplicate detection and refusing bundles would be code on top of the tokens, and non-strict mode gives up its unknown-option error, so that check moves into aclx too. It has no notion of commands or subcommands.

**Library behaviour on the same cases** (probed on Node 24.21.0):

- mri 1.2.0 and yargs-parser 22.0.1 (with `name` declared a string): `--name -x` gives `name: ''` and `x: true`, so the dash-led value is not consumed; `--name one --name two` gives an array; `-ab` bundles; mri turns `--due-date 1` into the number `1` unless declared a string; yargs-parser adds a camel-case alias (`dueDate`) beside `due-date`.
- commander 15.1.0 with `--name <v>`: consumes `-x` and `--dry` as the value (meets ADR 0006), but bundles `-ab` and lets the last `--name` win. Commander is a full command framework (help, subcommands, its own error output), not only a tokenizer.
- cac 7 bundles its parser (0 dependencies, one `dist/index.js`); its parsing of these cases was **not probed**. citty exposes a `parseArgs` export; **not probed**.

**In-house**: a tokenizer for exactly the ADR 0006/0007 grammar (long flags, `=`, single-letter aliases without bundling, `--`, consuming the next token, duplicate detection, reserved-name check) is roughly 150–250 lines plus tests; the type conversion from argv strings to wire types (ADR 0006 Consequences) is needed whichever tokenizer is used. **Estimate, not measured.**

### Time-sortable Run id

[ADR 0003](../adr/0003-one-project-workspace-owned-by-core.md) wants an id that is sortable by time and names the Artifact directory; the [glossary](../../GLOSSARY.md) entry for Run says the same.

| Option | Version, released | Licence | Format | Deps / pkgs | Disk | Import |
| - | - | - | - | - | - | - |
| `crypto.randomUUIDv7()` | built-in, **added v26.1.0 and v24.16.0** only ([crypto.md](https://github.com/nodejs/node/blob/main/doc/api/crypto.md#cryptorandomuuidv7options)) | n/a | UUIDv7 (RFC 9562) | 0 | 0 | n/a |
| uuidv7 | 1.2.1, 2026-03-22 | Apache-2.0 | ESM | 0 / 1 | 100 KB | 1.4 ms |
| ulid | 3.0.2, 2025-11-30 | MIT | ESM | 0 / 1 | 156 KB | 4.9 ms |
| ulidx | 2.4.1, 2024-08-25 | MIT | ESM | 1 (`layerr`) / 2 | 188 KB | not measured |
| uuid | 14.0.3, 2026-10-10 | MIT | ESM | 0 / 1 | 304 KB | 15.1 ms |

- On Node 22.x there is no built-in v7; `crypto.randomUUID()` is v4 (random, not sortable).
- The Node docs say its v7 "relies on a non-monotonic clock and is not guaranteed to be strictly increasing"; two Runs in the same millisecond sort by their random bits.
- **In-house**: a UUIDv7 is 48 bits of `Date.now()`, version and variant bits, and random bits from `crypto.getRandomValues`, about 15–25 lines. A ULID is the same idea in Crockford base32 (26 chars, no hyphens). **Estimate.**

### Atomic file writes for Artifacts

ADR 0003 already fixes the method: write to `.<bin>/tmp/` and rename into place. [ADR 0011](../adr/0011-a-skill-is-rendered-once-for-every-harness-and-installed-as-an-owned-copy.md) does the same for whole skill directories.

| Package | Version, released | Licence | Format | Deps / pkgs | Disk | Import | Note |
| - | - | - | - | - | - | - | - |
| write-file-atomic | 8.0.0, 2026-05-08 | ISC | CJS | 1 (`signal-exit`) / 2 | 188 KB | 8.3 ms | `engines: ^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`, above the aclx floor |
| atomically | 2.1.1, 2026-02-08 | MIT | ESM | 2 / 4 | 264 KB | 21.7 ms | retries on transient errors (per its README, **not verified in code**) |

- **Built-in**: `fsPromises.writeFile` to a temp path, then `fsPromises.rename` (both since v10.0.0, [fs.md](https://github.com/nodejs/node/blob/main/doc/api/fs.md)). On POSIX, `rename(2)` within one filesystem replaces the target atomically; the temp directory must be on the same filesystem as the target, which `.<bin>/tmp/` inside the Workspace guarantees. Windows behaviour of replacing an open file (EPERM/EBUSY) is the reason libraries retry; **not checked against Windows docs here**.
- **In-house**: ~20–40 lines including `fsync` and cleanup of the temp file on failure. A directory version for skills (write tree to temp dir, rename) is similar, but rename onto an existing non-empty directory fails, so an update must move the old directory aside first. **Estimate.**

### Git root and nearest `package.json`

[ADR 0003](../adr/0003-one-project-workspace-owned-by-core.md) puts the Workspace at the git root; [ADR 0010](../adr/0010-shipped-resources-are-declared-on-the-cli-and-read-at-runtime.md) resolves the package root as the nearest `package.json` above the real path of the entry file; `--project` skill installs target the git root (ADR 0011).

| Option | Version, released | Licence | Format | Deps / pkgs | Disk | Import |
| - | - | - | - | - | - | - |
| `module.findPackageJSON(specifier, base)` | built-in, **added v23.2.0 and v22.14.0**, Stability 1.1 Active Development ([module.md](https://github.com/nodejs/node/blob/main/doc/api/module.md#modulefindpackagejsonspecifier-base)) | n/a | n/a | 0 | 0 | n/a |
| find-up | 8.0.0, 2025-09-16 | MIT | ESM, `engines >=20` | 2 / 6 | 148 KB | 14.6 ms |
| package-up | 5.0.0, 2023-11-04 | MIT | ESM | 1 (`find-up-simple`) / 2 | 44 KB | 15.5 ms |
| empathic | 2.1.0, 2026-09-18 | MIT | dual (`.mjs`/`.js` per subpath; no root export) | 0 / 1 | 96 KB | 15.2 ms (`empathic/package`) |

- `findPackageJSON` is not available on 22.12 or 22.13, and is not marked stable.
- No Node built-in finds a git root. Options: an upward walk for a `.git` entry, which must accept a **file** as well as a directory (git worktrees and submodules use a `.git` file; this research ran in such a worktree), or spawning `git rev-parse --show-toplevel` (needs git on `PATH`, costs a child process; respects `GIT_DIR` and similar variables, which a walk does not).
- **In-house**: an upward walk with `fs.stat`/`fs.access` and `path.dirname` until the root is ~15–25 lines and serves both lookups; `fs.realpath` gives the real path of the entry file. **Estimate.**

### Media type detection for File references

`t.file` and `t.image` ([glossary](../../GLOSSARY.md): Resource type, File reference) need a media type for a path the caller names, and an image type needs to know a file really is an image.

| Package | Version, released | Licence | Format | Deps / pkgs | Disk | Import | Method |
| - | - | - | - | - | - | - | - |
| file-type | 22.4.0, 2026-12-17 | MIT | ESM-only, `engines >=22` | 4 / 10 | 764 KB | 28.6 ms | reads leading bytes (magic numbers) |
| magic-bytes.js | 1.13.1, 2026-07-24 | MIT | CJS | 0 / 1 | 128 KB | 4.5 ms | magic numbers |
| mime | 4.1.2, 2026-10-27 | MIT | ESM-only | 0 / 1 | 220 KB | 7.3 ms | extension table |
| mrmime | 2.0.1, 2025-02-17 | MIT | dual | 0 / 1 | 52 KB | 1.6 ms | extension table (small) |
| mime-types | 3.0.2, 2025-11-20 | MIT | CJS | 1 (`mime-db`) / 2 | 280 KB | 14.1 ms | extension table |

- **Built-in**: none. `util.MIMEType` parses and serialises a MIME string; it does not detect one.
- Extension tables and byte sniffing answer different questions: the extension says what the name claims, the bytes say what the file is. Text formats (JSON, CSV, Markdown) have no magic number, so sniffing alone cannot name them.
- **In-house**: a magic-byte table for the image formats an agent typically passes (PNG, JPEG, GIF, WebP, maybe AVIF/HEIC) plus a short extension map, ~30–60 lines. **Estimate.** Resource types resolve only at runtime, so none of this sits on the discovery fast path.

### SKILL.md frontmatter read/write and the sidecar hash

ADR 0011: frontmatter "is read with a YAML parser", `name` must match the directory, and install adds `Bash(<bin> --context)` to `allowed-tools`; the sidecar records a hash of every file.

| Package | Version, released | Licence | Format | Deps / pkgs | Disk | Import |
| - | - | - | - | - | - | - |
| yaml (eemeli) | 2.9.1, 2026-09-11 | ISC | dual via `exports`, own types | 0 / 1 | 1,280 KB | 15.1 ms |
| js-yaml | 5.6.0, 2026-12-09 | MIT | dual via `exports`, own types | 1 (`argparse`, for its CLI) / 2 | 1,848 KB | 3.7 ms |
| gray-matter | 4.0.3, **2021-04-24** | MIT | CJS | 4 / 10 (bundles js-yaml 3) | 1,136 KB | 14.0 ms |
| front-matter | 4.0.2, **2020-05-29** | MIT | CJS | 1 / 5 | 984 KB | 11.2 ms |

- Splitting the `---` fences from the body is ~10 lines in-house; the YAML parse itself is the part a library supplies. gray-matter and front-matter are wrappers around old js-yaml with no release for 4–5 years.
- Writing back: the `yaml` package's Document API keeps comments and key order when a document is edited and re-serialised ([eemeli.org/yaml](https://eemeli.org/yaml/), "Documents"); js-yaml `dump` re-serialises plain data and drops comments. **The yaml claim is from its docs, not probed here.**
- **Hashing**: `crypto.createHash('sha256')` exists on every supported Node. One-shot `crypto.hash()` was added in v21.7.0/v20.12.0 but was experimental until v25.5.0 / v24.13.1 ([crypto.md](https://github.com/nodejs/node/blob/main/doc/api/crypto.md#cryptohashalgorithm-data-options)), so on 22.x it is still experimental. Hashing a skill directory is ~10 lines with `fs.readdir({ recursive: true })` and `createHash`. No library is needed.

### Kebab-casing field names

ADR 0006 binds `dueDate` to `--due-date`. Outputs probed on Node 24.21.0:

| Key | change-case 5.4.4 | scule 1.3.0 | `s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()` |
| - | - | - | - |
| `dueDate` | `due-date` | `due-date` | `due-date` |
| `userID` | `user-id` | `user-id` | `user-id` |
| `htmlURLPath` | `html-url-path` | `html-url-path` | `html-urlpath` |
| `XMLHttpRequest` | `xml-http-request` | `xml-http-request` | `xmlhttp-request` |
| `field2Name` | `field2-name` | `field2-name` | `field2-name` |
| `snake_case` | `snake-case` | `snake-case` | `snake_case` |

- change-case 5.4.4 (2024-04-03, MIT, ESM-only, 0 deps, 52 KB, 2.0 ms) and scule 1.3.0 (2024-02-06, MIT, dual, 0 deps, 48 KB, 1.3 ms). Both last released over two years ago.
- **In-house**: one regex covers camelCase; acronym runs need a second rule (split before the last capital of a run), still under ~10 lines. The mapping must also be a type (ADR 0006 checks keys at type-check time), which no runtime library provides: a template-literal type for kebab-casing is in-house either way.

### Other needs the ADRs imply

- **JSON Schema for `--schema`**: `z.toJSONSchema` in Zod 4 (peer), per the ticket. Not re-verified here.
- **Recursive copy of skill directories** (ADR 0011): `fsPromises.cp` is stable since v22.3.0 ([fs.md](https://github.com/nodejs/node/blob/main/doc/api/fs.md#fspromisescpsrc-dest-options)).
- **Listing files for hashing**: `fs.readdir` with `recursive`; `fsPromises.glob` was added in v22.0.0 but marked stable only in v24.0.0 / v22.17.0 (fs.md).
- **User-scope skill targets**: `os.homedir()`.
- **Help text colour**, if wanted: `util.styleText` (added v21.7.0 / v20.12.0, util.md).
- **YAML** is the only runtime need found with no reasonable built-in or small in-house path.

## Toolchain needs

None of these is installed by a CLI built on aclx; their `engines` constrain contributors and CI, not users.

### TypeScript 7 status (shapes every row below)

- `typescript@7.0.2` was published 2026-07-08 and `7.1.2` on 2026-12-17; `latest` is 7.1.2, and 6.0.3 (2026-04-16) is the last JS-based line (npm registry). TypeScript 7 is the Go port: the `typescript` package now ships a `tsc` binary through per-platform optional dependencies (21 `@typescript/typescript-<os>-<arch>` packages; 34 MB installed on macOS arm64).
- Its root export is only `./lib/version.cjs`; the programmatic surface moved to subpaths `typescript/sync`, `typescript/async`, `typescript/ast`, … (7.1.2 `package.json`). Tools written against the 6.x `ts.createProgram` API do not work on 7.x unchanged.
- 7.0 shipped without an API; 7.1 ships "a new (and different) API" ([Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), [7.1 Beta](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-beta/)). `@typescript/typescript6` provides `tsc6` and re-exports the 6.0 API, so both can be installed side by side.
- `@typescript/native-preview` (the `tsgo` binary) last published 2026-07-07; `tsgo` is now simply `tsc` from `typescript@7`.

### Package manager and workspaces

| Tool | Version, released | Facts |
| - | - | - |
| pnpm | 12.30.1, 2026-12-17 | `engines >=18`; `workspace:` protocol, rewritten to real versions on publish ([pnpm docs: Workspace](https://pnpm.io/workspaces)) |
| npm | 12.2.0 (local) | built-in workspaces; ships with Node |
| Yarn | 4.19.0 (`@yarnpkg/cli-dist`), 2026-11-21 | `yarn` 1.22.22 on npm is the frozen classic line (2024-03-09) |
| Bun | 1.4.5, 2026-11-19 | workspaces; a different runtime from the Node aclx targets |

- Corepack "will no longer be distributed starting with Node.js v25" ([Node docs: Corepack](https://nodejs.org/dist/latest/docs/api/corepack.html)); pinning pnpm or Yarn on Node 25+ needs the userland `corepack` package or another installer.
- Changesets 3.2.0 declares `engines.pnpm >=10.0.0`, `engines.yarn >=4.5.2`, `engines.npm >=10.9.0` (registry), i.e. it expects one of these three. Bun workspace support in Changesets is **unconfirmed**.

### Build

The bar: lazy command modules (ADR 0010) stay separate chunks, and `.d.ts` resolves through an `exports` map with a `types` condition.

| Tool | Version, released | Engines | Facts |
| - | - | - | - |
| `tsc` (TypeScript 7.1.2) | 2026-12-17 | `>=16.20.0` | no bundling: one `.js` and one `.d.ts` per source file, so every `import()` target stays its own file. Probe: `tscout/index.js`, `tscout/commands/create.js` and their `.d.ts` |
| tsdown | 0.23.10, 2026-12-10 | `^22.18.0 \|\| ^24.11.0 \|\| >=26.0.0` | Rolldown 1.5 bundler, `.d.ts` via rolldown-plugin-dts; peer `typescript ^5 \|\| ^6 \|\| ^7`; pre-1.0 |
| tsup | 9.0.0, 2026-10-14 | `^22.18.0 \|\| ^24.11.0 \|\| >=26.0.0` | README: "This project is not actively maintained anymore. Please consider using tsdown instead." |
| pkgroll | 2.29.1, 2026-11-13 | `>=18` | Rollup + esbuild; reads entries from `package.json` `exports`; peer `typescript ^4 … ^7` plus optional `@typescript/typescript6` |
| unbuild | 3.6.1, 2025-08-15 | n/a | peer `typescript ^5.9.2` only |
| esbuild | 0.28.2, 2026-08-08 | `>=18` | emits no `.d.ts` |

**tsdown probe** (TypeScript 7.1.2, `--format esm`): output `dist/index.mjs`, `dist/create-b6d810b0.mjs`, `dist/index.d.mts`; the entry keeps `import("./create-b6d810b0.mjs")`, so the lazy command became a separate chunk. tsdown logged "Emit types with TypeScript Go" and warned "TypeScript Go is experimental. Some options will be unavailable." attw (`--profile esm-only`) reported 🟢 for `node16 (from ESM)` and `bundler`, and publint reported "All good!".

**rolldown-plugin-dts** 0.31.2 README: generators `tsc` (TypeScript 5.x or 6.x), `oxc` (requires `isolatedDeclarations`), `tsgo` ("TypeScript Go's asynchronous declaration emit API", TypeScript 7.1 or later), `tsrs` (experimental). The TS 7.0 CLI fallback is deprecated. tsdown's own [dts page](https://tsdown.dev/options/dts) turns `.d.ts` on automatically when `package.json` has `types` or an `exports` `types` entry, and does not mention tsgo.

Code splitting in tsup and pkgroll was **not probed**.

### Test runner

| Tool | Version, released | Engines | Facts |
| - | - | - | - |
| `node:test` | built-in | n/a | runs `.ts` directly only where Node strips types: enabled by default from v23.6.0 / v22.18.0, stable from v25.2.0 / v24.12.0 ([typescript.md](https://github.com/nodejs/node/blob/main/doc/api/typescript.md)); on 22.12 it needs `--experimental-strip-types` or a prior build. Type stripping ignores `tsconfig.json` and rejects `enum` and parameter properties |
| Vitest | 5.1.2, 2026-11-25 | `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0` | peer `vite ^6.4 \|\| ^7 \|\| ^8`; has type testing built in (next section) |
| Jest | 30.5.2, 2026-09-18 | `^18.14.0 \|\| ^20 \|\| ^22 \|\| >=24` | CJS-first; listed for completeness |

### Type tests against the built package

[ADR 0005](../adr/0005-schemas-are-zod-and-resource-types-resolve-after-a-pure-parse.md) requires type-inference tests "against the lowest supported TypeScript and Zod".

| Tool | Version, released | Engines / peer | Facts |
| - | - | - | - |
| TSTyche | 8.0.0, 2026-12-18 | `engines >=24`; peer `typescript >=5.4 <7.0 \|\| >=7.1` | runs tests on several TS versions via `--target` (ranges and tags), downloading them into its own store; TS 7.0 excluded "because it does not provide a programmatic API" ([TSTyche: TypeScript versions](https://tstyche.org/guides/typescript-versions)) |
| Vitest `--typecheck` + `expectTypeOf` | 5.1.2 | as above | "calls `tsc` or `vue-tsc` … and parses results" over `*.test-d.ts` files ([Vitest: Testing Types](https://vitest.dev/guide/testing-types)); runs one installed `tsc`, so several TS versions means several runs. TS 7 not mentioned in the docs; **unconfirmed** |
| expect-type | 1.4.0, 2026-06-25 | none | type-only assertion library (no runner); checked by whatever `tsc` compiles the test file |
| tsd | 0.33.0, 2025-08-05 | none | bundles its own compiler `@tsd/typescript ^5.9.2`, so tests run on TS 5.9 regardless of the project's TS |
| @arethetypeswrong/cli | 0.18.6, 2026-12-12 | `>=20` | checks how a packed tarball's `exports`/`types` resolve under node10, node16 and bundler; its core pins `typescript 5.6.1-rc` internally |
| publint | 0.3.25, 2026-10-01 | `>=18` | lints `package.json` fields against the packed files |

**TSTyche probe**: a test importing the probe by its own package name (`import { defineCmd } from 'exp-pkg'`) ran with "TypeScript 7.1.2", resolved through `exports` to `dist/index.d.mts`, passed a literal-type assertion and reported a deliberately wrong assertion as a failure naming `dist/index`. So type tests can target the built package through its `exports` map. The other runners were not probed this way.

### Lint and format

| Tool | Version, released | Engines / peer | Facts |
| - | - | - | - |
| ESLint + typescript-eslint | 10.17.0 / 8.76.0, 2026-12 | ESLint `^20.19.0 \|\| ^22.13.0 \|\| >=24`; peer `typescript >=4.8.4 <6.1.0` | type-aware rules need the TS 6 API; with TS 7 the documented workaround is aliasing `typescript` to `@typescript/typescript6` ([dependency versions](https://typescript-eslint.io/users/dependency-versions/), TS 7.0 announcement) |
| oxlint | 1.98.0, 2026-12-14 | `^20.19.0 \|\| >=22.12.0` | type-aware mode via `oxlint-tsgolint` ("uses the Go implementation of TypeScript 7.0") or `tsrs`; "currently supports 60 of the 62" typescript-eslint type-aware rules; "Rule coverage is incomplete" ([oxlint: type-aware](https://oxc.rs/docs/guide/usage/linter/type-aware.html)) |
| oxfmt | 0.83.0, 2026-12-14 | `^20.19.0 \|\| >=22.12.0` | formatter, pre-1.0 |
| Biome | 2.6.11, 2026-12-12 | `>=14.21.3` | linter and formatter in one binary; licence MIT OR Apache-2.0. Its type-aware rules use its own inference, not TS; **not verified here** |
| Prettier | 3.10.3, 2026-12-14 | `>=14` | formatter only |
| knip | 6.56.2, 2026-12-16 | `^20.19.0 \|\| >=22.12.0` | unused files, exports and dependencies; optional |

### Release and versioning

| Tool | Version, released | Engines | Facts |
| - | - | - | - |
| Changesets (`@changesets/cli`) | 3.2.0, 2026-12-11 | `^22.11 \|\| ^24 \|\| >=26` | change files per PR, versions and changelogs per workspace package |
| release-please | 17.13.0, 2026-12-17 | `>=22.0.0` | release PRs from Conventional Commits |
| semantic-release | 26.0.2, 2026-12-07 | `>=26.13` | fully automated from commits; Node floor above the others |
| release-it | 21.3.0, 2026-12-16 | `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` | interactive or CI release |
| bumpp | 12.3.0, 2026-09-03 | `^22.18.0 \|\| ^24.11.0 \|\| >=26.0.0` | version bump only |

How each handles a multi-package workspace was **not compared** in this note.

## Not confirmed

- Behaviour of cac and citty on the ADR 0006 argv cases; Windows rename semantics; atomically's retry logic.
- The `yaml` package's comment-preserving round trip (from its docs, not probed).
- Code splitting in tsup and pkgroll; Vitest typecheck with TypeScript 7 `tsc`; Bun workspace support in Changesets; Biome's type inference.
- All size and timing figures are from one macOS machine on Node 24.21.0; `util.parseArgs` was probed on 22.16.0, not on 22.12.0.
- In-house line counts are estimates, not written code.

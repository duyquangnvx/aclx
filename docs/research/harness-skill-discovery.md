# How agent harnesses discover skills and run embedded context commands

Research for [duyquangnvx/issues#803](https://github.com/duyquangnvx/issues/issues/803). Checked 2026-12-18 against official docs and source at these commits: `openai/codex` 49dad74, `anomalyco/opencode` 4714f9e, `microsoft/playwright-cli` d699ce8 (`@playwright/cli` 0.1.27), `firecrawl/cli` 5de741d (`firecrawl-cli` 1.31.0).

Each claim is tagged **verified** (with its source) or **unconfirmed**. Claims from `docs/source/design-conversation.txt` are re-checked in [the last section](#claims-from-the-design-conversation).

## Summary

| Harness | User scope | Project scope | Model sees at startup | Runs a command embedded in SKILL.md at load? |
| - | - | - | - | - |
| Agent Skills spec | not mandated; guide recommends `~/.<client>/skills`, `~/.agents/skills` | `<project>/.<client>/skills`, `<project>/.agents/skills` | name + description (~50–100 tokens/skill), optionally location | No. Not part of the spec |
| Claude Code | `~/.claude/skills` (+ enterprise, plugin, `--add-dir`) | `.claude/skills` in cwd and parents up to repo root; nested dirs load lazily | name + description (combined cap 1,536 chars; listing budget 1% of context) | **Yes**: `` !`cmd` `` and ` ```! ` blocks, run when the skill is invoked |
| Codex CLI | `~/.agents/skills`, deprecated `$CODEX_HOME/skills`, `/etc/codex/skills` (admin), bundled system | `.agents/skills` from cwd up to repo root; `.codex/skills` via project config layer | **name + location only** by default since 0.176.0 (descriptions behind `omit_skill_descriptions = false`) | No. SKILL.md is read verbatim |
| OpenCode | `~/.config/opencode/skills`, `~/.claude/skills`, `~/.agents/skills` | `.opencode/skills`, `.claude/skills`, `.agents/skills`, walking up to filesystem root | ID, name, description in the `skill` tool listing | No for skills. `` !`cmd` `` exists only in custom *commands* |
| Cursor (docs now Grok Build) | `~/.agents/skills`, `~/.cursor/skills`, plus `~/.claude/skills`, `~/.codex/skills` | `.agents/skills`, `.cursor/skills`, plus `.claude/skills`, `.codex/skills` | "available skills" (exact fields not documented) | Not documented; unconfirmed |

The only location every harness above reads is `.agents/skills` (project) and `~/.agents/skills` (user), except Claude Code, whose docs list only `.claude/skills`.

## Agent Skills specification

- The spec defines only what is inside a skill directory: `SKILL.md` with frontmatter `name` (≤64 chars, lowercase/digits/hyphens, must match the parent directory), `description` (≤1024 chars), optional `license`, `compatibility` (≤500 chars), `metadata` (string→string map), and experimental `allowed-tools`. **Verified**: [specification](https://agentskills.io/specification).
- Progressive disclosure: name + description load at startup for all skills (~100 tokens), the full body (<5000 tokens recommended) loads on activation, resources load on demand. **Verified**: [specification § Progressive disclosure](https://agentskills.io/specification#progressive-disclosure).
- The spec says nothing about running commands when a skill loads; `scripts/` holds code "agents can run". **Verified** (absence, by reading the full page): [specification](https://agentskills.io/specification).
- The spec "does not mandate where skill directories live"; the client guide recommends scanning `<project>/.<client>/skills`, `<project>/.agents/skills`, `~/.<client>/skills`, `~/.agents/skills`, calls `.agents/skills` "a widely-adopted convention for cross-client skill sharing", and notes some clients also scan `.claude/skills`. **Verified**: [Adding skills support § Where to scan](https://agentskills.io/client-implementation/adding-skills-support#where-to-scan).
- The catalog shown to the model holds `name`, `description` and optionally `location` (absolute SKILL.md path). Activation is either the model reading the file with its file tool, or a dedicated tool. Project skills should override user skills on name collision, and project-level loading may be gated on folder trust. **Verified**: same guide, Steps 1, 3, 4.

## Claude Code

Source: [Skills docs](https://code.claude.com/docs/en/skills) (markdown at `/docs/en/skills.md`) and [Tools reference](https://code.claude.com/docs/en/tools-reference).

### Discovery

- Locations: enterprise (managed settings dir), personal `~/.claude/skills/<name>/SKILL.md`, project `.claude/skills/<name>/SKILL.md`, nested `<subdir>/.claude/skills`, `--add-dir` directories, and plugins (`<plugin>/skills/<name>/SKILL.md`, invoked as `/plugin:skill`). **Verified**.
- Project skills load from `.claude/skills/` in the start directory and every parent up to the repo root; skills below the start directory load the first time Claude reads or edits a file there. **Verified**.
- Precedence: enterprise > personal > project. **Verified**.
- Claude Code follows the Agent Skills standard and extends it with invocation control, subagent execution and dynamic context injection. **Verified**.
- The docs do not mention `.agents/skills`. **Unconfirmed** whether Claude Code scans it (the page does not list it; absence of support not tested).

### What the model sees

- A listing of skill names and descriptions; the full content loads only when invoked. `description` + `when_to_use` are capped at 1,536 characters per skill (configurable via `skillListingMaxDescChars`). **Verified**.
- The listing budget is 1% of the context window (`skillListingBudgetFraction`, or `SLASH_COMMAND_TOOL_CHAR_BUDGET` for a fixed char count). On overflow, every name stays but descriptions are dropped starting with the least-invoked skills. **Verified**: [§ Skill descriptions are cut short](https://code.claude.com/docs/en/skills#skill-descriptions-are-cut-short).
- `disable-model-invocation: true` removes the description from context. **Verified**.

### Dynamic context injection (`` !`cmd` ``)

All **verified** from [Skills § dynamic context injection](https://code.claude.com/docs/en/skills) unless marked:

- **When**: the command runs when the skill is invoked (by the user or by Claude), before the content is sent to the model; its output replaces the placeholder. It does not run at session startup (the startup listing has only name and description).
- **Syntax**: inline `` !`cmd` `` only at line start or after whitespace (`` KEY=!`cmd` `` stays literal); multi-line uses a fenced ` ```! ` block. Output is inserted once and not re-scanned.
- **Working directory**: the session shell's current directory, which moves when Claude runs `cd`. Use `${CLAUDE_SKILL_DIR}` / `${CLAUDE_PROJECT_DIR}` for stable paths.
- **stderr**: with the default `bash` shell, stderr is merged into stdout and appears in the injected text.
- **Non-zero exit**: any non-zero exit is a failure, and **a failed command aborts the whole skill invocation**; Claude never sees the skill content. The error reads `Shell command failed for pattern "..."` and includes the command's output. Exception: exit 1 from `grep`, `rg`, `egrep`, `fgrep`, `find`, `diff`, `test`, `[`, `git diff`, `git grep` is treated as a normal result ([Tools reference](https://code.claude.com/docs/en/tools-reference)). Append `|| true` to tolerate other non-zero exits.
- **Timeout**: the Bash tool's default 2-minute timeout. If the Bash tool moves the command to the background, the skill still renders with a note naming the background task; a command it never backgrounds is killed and the invocation aborts.
- **Permissions**: injected commands never prompt. Each is checked against permission rules; a deny match aborts with `Shell command permission check failed for pattern "..."`. Outside auto mode, anything other than "allow" aborts, so the command must be pre-approved, e.g. via the skill's own `allowed-tools` (deny/ask rules still win; managed-only policies and bare-repo folders can ignore `allowed-tools`). In auto mode, a command needing approval does not abort; the skill loads with an instruction telling Claude to run the command itself.
- **Hooks / policy**: `PreToolUse` hooks don't fire for injected commands; `PreSkillShellCommand` does. `"disableSkillShellExecution": true` replaces each command with `[shell command execution disabled by policy]` for user, project, plugin and add-dir skills.
- **Command resolution**: the docs do not say which `tracker` binary a bare `` !`tracker --context` `` resolves to. **Unconfirmed** (inference: the session shell's `PATH`, so a project-local `node_modules/.bin/tracker` is not used unless it is on `PATH`).

### Distribution

- Plugins are Claude Code's packaging unit for skills; a skill folder with `.claude-plugin/plugin.json` can also load as a plugin. **Verified**.

## Codex CLI

Sources: [Build skills docs](https://learn.chatgpt.com/docs/build-skills) (`developers.openai.com/codex/skills` now 308-redirects there) and `openai/codex` source at 49dad74.

- **Locations**: REPO `$CWD/.agents/skills`, parents, and `$REPO_ROOT/.agents/skills`; USER `$HOME/.agents/skills`; ADMIN `/etc/codex/skills`; SYSTEM bundled (`skill-creator`, `skill-installer`). Symlinked skill folders are followed. **Verified**: docs.
- The source also keeps `$CODEX_HOME/skills` (`~/.codex/skills`) as a "deprecated user skills location ... kept for backward compatibility", and reads `skills/` under a project config layer (`.codex/skills`). **Verified**: `codex-rs/ext/skills/src/host_roots.rs` (`roots_from_layer_stack`).
- Duplicates are not merged; both can appear. The docs define no precedence order. **Verified**: docs.
- **Startup catalog**: 0.175.0 listed name, location and description; **since 0.176.0 the default lists only names and locations**. `omit_skill_descriptions = false` under `[features]` restores descriptions. **Verified**: docs, and `codex-rs/features/src/lib.rs` (`omit_skill_descriptions`, `Stage::Stable`, `default_enabled: true`).
- Catalog budget: 2% of the context window (8,000 chars if unknown), `skills.max_context_tokens` up to 10,000; descriptions are shortened first, then skills are omitted with a warning. **Verified**: docs; the warning strings are in `codex-rs/ext/skills/src/render.rs`.
- Catalog line format: `- {name}: ({kind}: {locator})` without a description, `- {name}: {description} ({kind}: {locator})` with one. **Verified**: `render.rs`.
- **Activation**: the model is told to read `SKILL.md` completely before acting (file read, or `skills.read` for remote packages); explicit `$skill` mention injects the file contents verbatim inside `<skill><name>…</name><path>…</path>…</skill>`. **Verified**: `ext/skills/src/catalog_prompt.rs`, `fragments.rs`, `extension.rs`.
- **Embedded commands**: no load-time command execution. The skills crates contain no `` !` `` handling and inject contents unchanged, so a `` !`tracker --context` `` line reaches the model as literal text. Whether the model then runs it is up to the model. **Verified** (source search), behaviour of the model **unconfirmed**.
- Implicit invocation can be disabled with `policy.allow_implicit_invocation: false` in `agents/openai.yaml`. Install skills with `$skill-installer`; plugins are the recommended distribution beyond one setup. **Verified**: docs.

## OpenCode

Sources: [Skills docs](https://opencode.ai/docs/skills/) and `anomalyco/opencode` at 4714f9e.

- **Locations**: global `~/.config/opencode/skills`, plus `~/.claude/skills` and `~/.agents/skills`; project `.opencode/skills`, plus `.claude/skills` and `.agents/skills`, searched from cwd up to the filesystem root. **Verified**: docs.
- **Startup**: the list "includes only the ID, name, and description, not the full Markdown body". Skills without `description` are not advertised. The file path sets the ID; `name` is a display label. **Verified**: docs.
- **Activation**: the model calls the `skill` tool with the exact ID; OpenCode checks the `skill` permission (`allow` / `ask` / `deny`, last match wins), adds the body without frontmatter, the base directory and up to ten supporting file paths. **Verified**: docs.
- **Embedded commands**: none for skills. The `` !`cmd` `` regex exists only in custom command templates (`packages/core/src/config/plugin/command.ts`, `shellRegex`), which run in the project directory with stdin ignored and stdout+stderr combined; a spawn error becomes `Shell interpolation failed for "<cmd>"`. **Verified**: source. Whether a non-zero exit fails a command template is **unconfirmed** (depends on `AppProcess.run`, not traced).

## Cursor

- `cursor.com/docs/context/skills` now 308-redirects to `docs.grok.com/build/agents-window/skills`, which documents "Grok Build" but still uses Cursor paths (`.cursor/skills`, `/update-cursor-settings`). **Verified**: HTTP redirect observed 2026-12-18. The product relationship is **unconfirmed**.
- **Locations**: project `.agents/skills/`, `.cursor/skills/`; user `~/.agents/skills/`, `~/.cursor/skills/`; for compatibility also `.claude/skills/`, `.codex/skills/` and their home equivalents. Nested subdirectories are scanned recursively. **Verified**: [docs.grok.com skills](https://docs.grok.com/build/agents-window/skills).
- **Startup**: "The agent is presented with available skills and decides when they are relevant"; exact fields **unconfirmed**. `disable-model-invocation: true` limits a skill to explicit `/skill-name`. **Verified**: same page.
- **Embedded commands**: the page does not mention load-time command execution; scripts run when the agent chooses to. **Unconfirmed** (documentation silence only; Cursor is closed source).

## How existing CLIs ship skills

### playwright-cli (`@playwright/cli` 0.1.27)

- `playwright-cli install --skills` copies the skill into `.claude/skills` (default), `--skills=agents` into `.agents/skills`, `--global` into the home directory. **Verified**: [README § Installing skills](https://github.com/microsoft/playwright-cli#installing-skills).
- The skill source ships inside the `playwright-core` package (`lib/tools/skills/playwright-cli/SKILL.md`), so it is versioned with the binary. **Verified**: `skillCheck.js` (`bundledSkillFile`).
- **Staleness**: at most once a day, on workflow commands, the CLI compares the bundled SKILL.md byte-for-byte with `./.claude/skills/playwright-cli/SKILL.md` and `./.agents/skills/playwright-cli/SKILL.md` and prints a framed stderr warning telling the user to rerun `install --skills`. It only checks project-scope copies, not `--global` ones. **Verified**: `skillCheck.js`, `playwright-cli.js` (`checkForUpdates`).
- **Local vs global**: no version reconciliation. The SKILL.md tells the agent: if global `playwright-cli` is missing, check `npx --no-install playwright --version` and use `npx playwright cli` (Playwright ≥1.59) "in all commands"; otherwise install globally. `allowed-tools` pre-approves `Bash(playwright-cli:*) Bash(npx playwright:*) Bash(npx --no-install playwright:*)`. The update notice offers both `npm install -g` and `npm install --save-dev`. **Verified**: `skills/playwright-cli/SKILL.md`, `playwright-cli.js` (`printNotice`).
- The SKILL.md has no embedded `` !` `` command. **Verified**.

### firecrawl CLI (`firecrawl-cli` 1.31.0)

- `firecrawl init` / `firecrawl setup <family|skill>` installs skills into the shared `~/.agents/skills` and symlinks them into each *detected* harness's global skills directory (`--agent <name>` to target one); project-only targets are excluded. Falls back to `npx skills add … --global` if the native installer fails. **Verified**: [README § Setup Skills](https://github.com/firecrawl/cli#setup-skills-workflows-and-mcp), `src/commands/init.ts`, `src/commands/skills-native.ts` (per-harness directory table, stated to mirror the `npx skills` registry).
- Skills are fetched from GitHub (`firecrawl/cli` repo by default, also `firecrawl/skills`) via `git clone` or the tarball API, i.e. from the repo's default branch, **not** from the installed binary's package. **Verified**: `skills-native.ts` (`DEFAULT_REPO`, clone/tarball fallback).
- **Staleness**: `skill-update-notice.ts` checks the remote catalog tree (every 20 h, notice at most every 12 h) and prints an update box when installed skills differ. **Verified**: constants in `src/utils/skill-update-notice.ts`.
- **Local vs global**: the launcher (`dist/launcher.js`) detects its install channel (npm/pnpm/bun/yarn global, brew, standalone binary, npx). Global package-manager installs may hand off to a newer self-managed version; "package runners, local dependencies, and system package managers retain their selected release". **Verified**: `src/launcher.ts`, `src/utils/install-channel.ts`. Skills are global and unversioned, so a local older binary can run with newer skills. **Inference** from the above.

## Claims from the design conversation

| Claim (L303–410, L635–763) | Status |
| - | - |
| Global npm install doesn't make the CLI visible to agents; skill install is a separate step | **Verified**: no harness scans `node_modules`; all scan fixed skill dirs (above). The Agent Skills guide says to skip `node_modules` |
| `playwright-cli install --skills` solves registration | **Verified**, with defaults `.claude/skills`, `--skills=agents`, `--global` |
| Codex ≥0.176.0 lists only name and location by default | **Verified** (docs + `features/src/lib.rs`) |
| Claude Code supports `` !`command` ``, run before content reaches the model, output injected | **Verified** |
| Claude Code may abort the whole skill load if the command fails or fails permission checks | **Verified**, and stricter than stated: any non-zero exit (except listed search commands) aborts; outside auto mode any non-"allow" permission result aborts |
| In Bash mode stderr is injected | **Verified** (default `bash` shell merges stderr into stdout) |
| Dynamic injection is not in the Agent Skills spec | **Verified** |
| OpenCode loads Markdown + supporting files without shell injection | **Verified** for skills; OpenCode does have `` !`cmd` `` for commands |

## Implications for acli

1. **Never let `--context` fail.** In Claude Code a non-zero exit aborts the skill entirely. `tracker --context` must exit 0 on every recoverable problem (no network, no auth, unreadable config) and report it inside its output; only a missing binary should fail. Guarding that with `` !`tracker --context || echo "tracker not on PATH"` `` is possible, but whether an `allowed-tools` rule for `tracker` also approves the compound `||` command is **unconfirmed** and needs a test.
2. **Keep stderr clean and output small.** stderr is injected verbatim, so update notices or deprecation warnings would land in the model's context. `--context` must write nothing to stderr and stay fast (well under the 2-minute timeout; no network on the hot path).
3. **Pre-approve it.** Outside auto mode the command must pass permission checks or the skill aborts. The generated SKILL.md should carry `allowed-tools: Bash(tracker --context)` (or `Bash(tracker:*)`).
4. **Claude Code is the only harness that executes it.** Codex, OpenCode and Cursor deliver the line as literal text. The skill body must still read well if `` !`tracker --context` `` is not expanded: follow it with a plain instruction "If the block above is not JSON, run `tracker --context` first". This removes the need for per-harness rendering in the MVP.
5. **The description is not guaranteed to be seen.** Codex ≥0.176.0 shows only name + location by default, and Claude Code drops descriptions under budget pressure. The skill `name` must carry the binary and capability (e.g. `tracker-issues`), not rely on the description to trigger.
6. **Install to `.agents/skills` plus `.claude/skills`.** `~/.agents/skills` covers Codex, OpenCode and Cursor; Claude Code needs `~/.claude/skills` (or a plugin). Firecrawl's pattern of one copy in `~/.agents/skills` symlinked into harness dirs avoids drift.
7. **Version skew is unsolved by others.** Playwright byte-compares the bundled skill with project copies and warns; firecrawl ships unversioned skills from GitHub. A thin skill whose only dynamic content comes from `tracker --context` sidesteps skew for docs, but `--context` should report its own resolved binary path and version so the agent can see when a global binary answers for a project that pins a different local one. Which binary a bare `tracker` resolves to inside a harness is unconfirmed and needs a test.

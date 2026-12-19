---
"@aclx/core": minor
---

Install a CLI's skills into every harness with `<bin> self skills install|status|uninstall`. Skill sources live in `skills/<name>/SKILL.md` (or the directory `defineCli({ skills })` names); a `{{context}}` line renders as the harness-safe `--context` command and adds `Bash(<bin> --context)` to `allowed-tools`. Copies go to `.agents/skills` and `.claude/skills` in the home directory, or at the project root with `--project`, each with an `.aclx.json` sidecar so that `status` reports `missing`, `current`, `outdated`, `modified` or `foreign`. `@aclx/core` now depends on `yaml`, loaded only by these commands. `testCli` takes a `home` option, a fresh temporary directory by default.

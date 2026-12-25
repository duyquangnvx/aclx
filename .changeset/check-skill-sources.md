---
"@aclx/core": minor
---

`checkCli` now checks the skills the package ships. It reports every directory in `skills/` that `self skills install` cannot install, and a skills directory that holds no skill, such as one with `skills/SKILL.md` in place of `skills/<name>/SKILL.md`.

The `name` and `description` of a skill must now follow the [Agent Skills specification](https://agentskills.io/specification): a `name` of 1 to 64 lowercase letters, digits and single hyphens between them, and a `description` of 1 to 1024 characters that is not only spaces. `self skills install`, `status` and `uninstall` fail with `INTERNAL` on a skill that breaks these rules, as they already did when `name` was not the name of the folder.

To upgrade: run `checkCli` and correct each `name`, with its folder, and each `description` it reports.

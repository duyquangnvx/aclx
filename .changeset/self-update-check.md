---
"@aclx/core": minor
---

Every CLI has the command `self update-check`. It says whether a newer version is on the registry, and which commands install it: `npm install -g` with the global folder of the running copy, and `self skills install` when the CLI ships skills. It never runs them. Both the question and the command name the registry in the `publishConfig` of the CLI, unless it is npm's default. `checkCli` reports one that is no plain `http` or `https` address. For a copy that npm did not install globally, the answer names the newer version and gives the `reason` why there is no command. The page `docs/publishing.md` now gives the one way to install and to upgrade a CLI; put it in the README of yours.

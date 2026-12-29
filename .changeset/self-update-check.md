---
"@aclx/core": minor
---

Every CLI has the command `self update-check`. It says whether a newer version is on the registry, and which commands install it: `npm install -g` with the global folder of the running copy, and `self skills install` when the CLI ships skills. It never runs them. A copy that npm did not install globally gets the newer version and the `reason` why there is no command. The page `docs/publishing.md` now gives the one way to install and to upgrade a CLI; put it in the README of yours.
